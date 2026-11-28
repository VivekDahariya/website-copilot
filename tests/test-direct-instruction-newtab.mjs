import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;
import { runAgent } from '../src/agent/agent.js';
import { DIRECT_INSTRUCTION_GOAL } from '../src/agent/direct-instruction.js';
import { buildCatalog, decideNextAction } from '../src/agent/local-reasoner.js';
import { openTabRequest, closeTabRequest, withoutNamedAddresses, normalizeAddress, sameDestination } from '../src/agent/tab-operations.js';

// Opening a page in a new tab and closing a tab, on request: the address comes
// from the user's words, the result from the browser's own list of tabs.
let passed = 0;
const ok = message => { passed += 1; console.log('PASS:', message); };

// 1. What the instruction asks for.
{
  const open = text => openTabRequest(text)?.addresses ?? null;
  assert.deepEqual(open('Open example.org in a new tab and tell me its title'), ['https://example.org/']);
  assert.deepEqual(open('Open a new tab and go to http://127.0.0.1:4318/b.html then read it'), ['http://127.0.0.1:4318/b.html']);
  assert.deepEqual(open('In a new tab, open https://news.example.com/world. Then close the new tab'), ['https://news.example.com/world']);
  assert.deepEqual(open('Open a new tab with localhost:4000/page and another tab with www.wikipedia.org'),
    ['http://localhost:4000/page', 'https://www.wikipedia.org/']);
  for (const text of [
    'Click Help to open it in a new tab',
    'Open example.com, click Help (opens in a new tab)',
    'Download report.pdf in a new tab',
    'Switch to the new tab and read it',
    'Open the Pricing page',
    'Click the Sport link']) assert.equal(open(text), null, text);
  assert.equal(closeTabRequest('Close the new tab and go back to the first tab'), true);
  assert.equal(closeTabRequest('Close the second browser tab.'), true);
  assert.equal(closeTabRequest('Close the cookie banner'), false);
  assert.equal(closeTabRequest('Open example.org in a new tab'), false);
  assert.equal(normalizeAddress('javascript:alert(1)'), null);
  assert.equal(normalizeAddress('file:///etc/passwd'), null);
  assert.equal(normalizeAddress('report.pdf'), null);
  assert.equal(sameDestination('https://www.example.org/x/', 'example.org/x'), true);
  assert.equal(sameDestination('https://example.org/x', 'https://example.org/y'), false);
  ok('the instruction decides what may be opened or closed');
}

const pages = {
  '/a': '<title>Site A</title><h1>Alpha home</h1><a href="/a2">More alpha</a> <a href="/beta-info">Beta</a>',
  '/beta-info': '<title>Beta info</title><h1>Beta info</h1>',
  '/beta': '<title>Beta</title><h1>Beta page</h1>',
  '/a2': '<title>Alpha more</title><h1>Alpha more</h1>',
  '/b': '<title>Site B</title><h1>Beta home</h1><p>Beta is the second site.</p>'
};
const server = http.createServer((request, response) => {
  const path = new URL(request.url, 'http://x').pathname;
  if (path === '/elsewhere') {   // a named address that sends the browser to another site
    response.writeHead(302, { location: `http://127.0.0.1:${server.address().port}/b` });
    return response.end();
  }
  response.writeHead(pages[path] ? 200 : 404, { 'content-type': 'text/html' });
  response.end(pages[path] ?? 'nope');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const home = `http://127.0.0.1:${port}`;          // the first tab's site
const other = `http://localhost:${port}`;         // a different site to the browser
const browser = await chromium.launch({ headless: true,
  ...(process.env.WC_TEST_CHROMIUM ? { executablePath: process.env.WC_TEST_CHROMIUM } : {}),
  args: ['--no-sandbox'] });
const realFetch = globalThis.fetch;

// A run in a fresh browser context with a scripted model. `script(payload, call)`
// returns the action the model "chooses"; every payload is kept.
async function run(instruction, script) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(home + '/a');
  const seen = [];
  globalThis.fetch = async (_url, request) => {
    const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
    seen.push(payload);
    const action = script(payload, seen.length) ?? { ref: '', operation: 'done', value: '' };
    return { ok: true, json: async () => ({ message: { content: JSON.stringify(action) } }) };
  };
  const realLog = console.log; console.log = () => {};
  let result;
  try {
    result = await executeNaturalLanguageTask(page, instruction, { orchestratorOptions: { agentOptions: { maxSteps: 6 } } });
  } finally { console.log = realLog; }
  const record = result.execution?.result ?? {};
  const out = { status: result.status, reason: record.reason, history: record.history ?? [], seen,
    tabs: context.pages().filter(item => !item.isClosed()).map(item => item.url()) };
  await context.close();
  return out;
}
const done = { ref: '', operation: 'done', value: '' };
const offered = (payload, operation) => (payload.pageActions ?? []).find(item => item.operation === operation);

try {
  // 2. Open a named page in a new tab.
  {
    const r = await run(`Open ${other}/b in a new tab.`, (payload, call) => {
      const open = offered(payload, 'open_tab');
      return open ? { ref: '', operation: 'open_tab', value: open.value } : done;
    });
    assert.equal(r.status, 'verified_complete', String(r.reason));
    assert.deepEqual(r.tabs, [home + '/a', other + '/b'], 'the first tab stays, the second holds the page');
    assert.equal(offered(r.seen[0], 'open_tab')?.value, other + '/b', 'the planner is offered the named address');
    const entry = r.history.find(item => item.decision.operation === 'open_tab');
    assert.equal(entry.execution.verified, true);
    assert.equal(entry.execution.urlAfter, other + '/b');
    assert.equal(offered(r.seen[1] ?? {}, 'open_tab'), undefined, 'not offered again once opened');
    ok('a page named in the instruction opens in a new tab, and the browser shows it');
  }

  // 3. Open it, then close it: back on the first tab with one tab left.
  {
    const r = await run(`Open ${other}/b in a new tab, then close the new tab.`, payload => {
      const open = offered(payload, 'open_tab');
      if (open) return { ref: '', operation: 'open_tab', value: open.value };
      const close = offered(payload, 'close_tab');
      return close ? { ref: close.ref, operation: 'close_tab', value: '' } : done;
    });
    assert.equal(r.status, 'verified_complete', String(r.reason));
    assert.deepEqual(r.tabs, [home + '/a']);
    const close = r.history.find(item => item.decision.operation === 'close_tab');
    assert.equal(close.execution.verified, true);
    assert.equal(close.execution.tabsOpen, 1);
    assert.equal(close.execution.urlAfter, home + '/a');
    ok('the new tab is closed and the run ends on the first tab');
  }

  // 4. Negative: an address the instruction did not name is never opened.
  {
    const r = await run(`Open ${other}/b in a new tab.`, () =>
      ({ ref: '', operation: 'open_tab', value: `${other}/a2` }));
    assert.notEqual(r.status, 'verified_complete');
    assert.deepEqual(r.tabs, [home + '/a'], 'no tab was opened');
    assert.equal(r.history.some(item => item.decision.operation === 'open_tab'), false);
    ok('an address the user did not name is refused');
  }

  // 5. Negative: no new tab asked for, nothing is offered and nothing opens.
  {
    const r = await run('Click the More alpha link.', payload => {
      assert.equal(payload.pageActions, undefined, 'no page actions offered');
      return { ref: '', operation: 'open_tab', value: `${other}/b` };
    });
    assert.deepEqual(r.tabs, [home + '/a']);
    assert.equal(r.history.some(item => item.decision.operation === 'open_tab'), false);
    ok('without a request for a new tab, none is offered or opened');
  }

  // 6. Negative: "done" without a tab opened is not accepted.
  {
    const r = await run(`Open ${other}/b in a new tab.`, () => done);
    assert.notEqual(r.status, 'verified_complete', 'completion claimed with no tab opened');
    assert.deepEqual(r.tabs, [home + '/a']);
    ok('a completion claim with no tab opened is rejected');
  }

  // 7. Negative: a page that does not load leaves no stray tab, and is not success.
  {
    const r = await run('Open http://127.0.0.1:1/x in a new tab.', payload => {
      const open = offered(payload, 'open_tab');
      return open ? { ref: '', operation: 'open_tab', value: open.value } : done;
    });
    assert.notEqual(r.status, 'verified_complete');
    assert.deepEqual(r.tabs, [home + '/a'], 'the failed tab was closed again');
    ok('an address that does not load is not reported as opened and leaves no tab behind');
  }

  // 8. Negative: with one tab, nothing can be closed; the first tab is never closed.
  {
    const only = await run('Close the new tab.', (payload, call) => {
      assert.equal(offered(payload, 'close_tab'), undefined, 'nothing to close is offered');
      return { ref: 'tab_1', operation: 'close_tab', value: '' };
    });
    assert.deepEqual(only.tabs, [home + '/a']);
    assert.notEqual(only.status, 'verified_complete');

    const first = await run(`Open ${other}/b in a new tab, then close the first tab.`, payload => {
      const open = offered(payload, 'open_tab');
      if (open) return { ref: '', operation: 'open_tab', value: open.value };
      assert.equal(offered(payload, 'close_tab')?.ref === 'tab_1', false, 'the first tab is not offered for closing');
      return { ref: 'tab_1', operation: 'close_tab', value: '' };
    });
    assert.equal(first.tabs.length, 2, 'both tabs are still open');
    assert.notEqual(first.status, 'verified_complete');
    ok('the only tab and the tab the run started on are never closed');
  }

  // 9. Negative: the tab was opened but never closed, and the task said close it.
  {
    const r = await run(`Open ${other}/b in a new tab, then close the new tab.`, payload => {
      const open = offered(payload, 'open_tab');
      return open ? { ref: '', operation: 'open_tab', value: open.value } : done;
    });
    assert.notEqual(r.status, 'verified_complete', 'completion claimed with the tab still open');
    assert.equal(r.tabs.length, 2);
    ok('a completion claim with the tab still open is rejected');
  }

  // 10. The agent itself refuses what the planner must not ask for, even when a
  //     scripted planner asks for it (the planner's own checks are not the only guard).
  {
    const attempt = async (instruction, actions) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(home + '/a');
      let index = 0;
      const reasoner = async () => actions[index++] ?? done;
      const realLog = console.log; console.log = () => {};
      let result;
      try {
        result = await runAgent(page, instruction, DIRECT_INSTRUCTION_GOAL, { reasoner,
          originalInstruction: instruction, maxSteps: actions.length + 2 });
      } finally { console.log = realLog; }
      const out = { status: result.status, tabs: context.pages().filter(item => !item.isClosed()).map(item => item.url()) };
      await context.close();
      return out;
    };
    const unnamed = await attempt(`Open ${other}/b in a new tab.`,
      [{ ref: '', operation: 'open_tab', value: `${other}/a2` }]);
    assert.deepEqual(unnamed.tabs, [home + '/a'], 'agent: an unnamed address is not opened');
    const unasked = await attempt('Click the More alpha link.',
      [{ ref: '', operation: 'open_tab', value: `${other}/b` }]);
    assert.deepEqual(unasked.tabs, [home + '/a'], 'agent: no tab opens when none was asked for');
    const startTab = await attempt(`Open ${other}/b in a new tab, then close the first tab.`,
      [{ ref: '', operation: 'open_tab', value: `${other}/b` }, { ref: 'tab_1', operation: 'close_tab', value: '' }]);
    assert.equal(startTab.tabs.length, 2, 'agent: the start tab is not closed');
    const unrequested = await attempt(`Open ${other}/b in a new tab.`,
      [{ ref: '', operation: 'open_tab', value: `${other}/b` }, { ref: 'tab_2', operation: 'close_tab', value: '' }]);
    assert.equal(unrequested.tabs.length, 2, 'agent: no tab closes when none was asked to');
    ok('the agent refuses unnamed addresses, unrequested tabs and closing the start tab on its own');
  }

  // 11. A named address that lands on a different site is not "opened".
  {
    const r = await run(`Open ${other}/elsewhere in a new tab.`, payload => {
      const open = offered(payload, 'open_tab');
      return open ? { ref: '', operation: 'open_tab', value: open.value } : done;
    });
    const entry = r.history.find(item => item.decision.operation === 'open_tab');
    assert.equal(entry?.execution.verified, false, 'the tab is on another site than the one named');
    assert.notEqual(r.status, 'verified_complete');
    ok('a named address that ends up on another site is not reported as opened');
  }

  // 12. The words of an address are not the names of controls. A link called "Beta"
  //     is not what "Open .../beta in a new tab" asks for. (Seen live: the planner
  //     clicked a link called "About" because the address ended in /about.)
  {
    const ask = `Open ${other}/beta in a new tab.`;
    const observation = { url: home + '/a', title: 'Site A', actionableElements: [
      { ref: 'e1', tag: 'a', label: 'More alpha', href: '/a2' }, { ref: 'e2', tag: 'a', label: 'Beta', href: '/beta-info' }] };
    assert.equal(buildCatalog(observation, [], null, ask)[0].label, 'Beta', 'precondition: the address words rank the link first');
    assert.equal(buildCatalog(observation, [], null, withoutNamedAddresses(ask))[0].label, 'More alpha', 'with the address taken out, the link is not ranked first');
    assert.equal(withoutNamedAddresses('Click the Beta link.'), 'Click the Beta link.', 'other instructions are untouched');
    // Through the planner itself: what the model is shown first.
    let shown = null;
    globalThis.fetch = async (_url, request) => {
      shown = JSON.parse(JSON.parse(request.body).messages[1].content).availableElements.map(item => item.label);
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({ ref: '', operation: 'open_tab', value: other + '/beta' }) } }) };
    };
    await decideNextAction(ask, { ...observation, availableTabs: [{ ref: 'tab_1', active: true }] }, [], [], { type: 'direct_instruction' }, null);
    assert.equal(shown[0], 'More alpha', 'the planner is not shown the link named by the address first');
    ok('the words of an address to open do not rank page links');
  }

  // 13. Seen live: after the tab was opened the planner kept switching between tabs.
  //     A one-part "open it in a new tab" is checked for completion instead.
  {
    const r = await run(`Open ${other}/beta in a new tab.`, payload => {
      const open = offered(payload, 'open_tab');
      if (open) return { ref: '', operation: 'open_tab', value: open.value };
      return { ref: 'tab_1', operation: 'switch_tab', value: '' };   // never says done
    });
    assert.equal(r.status, 'verified_complete', String(r.reason));
    assert.equal(r.history.filter(item => item.decision.operation === 'switch_tab').length, 0);
    ok('once the named page is open in its own tab the run is checked for completion, not left switching tabs');
  }

  // 14. A task that asks only for tab operations does not accept an unrequested click.
  {
    for (const ask of [`Open ${other}/beta in a new tab.`, `Open ${other}/beta in a new tab, then close the new tab.`]) {
      let clicked = false;
      const r = await run(ask, payload => {
        const link = (payload.availableElements ?? []).find(item => item.label === 'More alpha');
        if (!clicked && link) { clicked = true; return { ref: link.ref, operation: 'click', value: '' }; }
        const open = offered(payload, 'open_tab');
        if (open) return { ref: '', operation: 'open_tab', value: open.value };
        const close = offered(payload, 'close_tab');
        return close ? { ref: close.ref, operation: 'close_tab', value: '' } : done;
      });
      assert.equal(clicked, true, 'precondition: the planner clicked the link');
      assert.notEqual(r.status, 'verified_complete', `an unrequested click is not accepted: ${ask}`);
    }
    ok('an unrequested click in a tab-only task is not accepted as success');
  }
} finally {
  globalThis.fetch = realFetch;
  await browser.close();
  server.close();
}
console.log(`new tab: PASS (${passed} groups)`);
