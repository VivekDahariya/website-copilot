// A link that opens a tab of its own is followed even when the browser shows the
// tab late. The pages below open the tab after a delay longer than the short wait
// the agent gives an ordinary click, so only waiting for the tab itself passes.
// A scripted stand-in model picks the click; tab handling, execution and the
// completion check are real.
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
import { targetOpensNewContext, linkOpensNewContext, waitUntil } from '../src/agent/new-context-link.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;

const LATE_MS = 900;
const lateOpen = `onclick="event.preventDefault(); var u = this.href; setTimeout(function () { window.open(u, '_blank'); }, ${LATE_MS});"`;
const pages = {
  '/late': `<title>Late tab</title><h3>Late tab</h3><a href="/new" target="_blank" ${lateOpen}>Click Here</a>`,
  '/late-base': `<title>Late tab, page-wide target</title><base target="_blank"><h3>Late tab</h3><a href="/new" ${lateOpen}>Click Here</a>`,
  '/never': '<title>No tab</title><h3>No tab</h3><a href="/new" target="_blank" onclick="event.preventDefault();">Click Here</a>',
  '/same': '<title>Same tab</title><h3>Same tab</h3><a href="/new" target="_self">Click Here</a>',
  '/new': '<title>New Window</title><h3>New Window</h3><p>Fresh content.</p>'
};
const server = http.createServer((request, response) => {
  const body = pages[request.url];
  response.writeHead(body ? 200 : 404, {'content-type': 'text/html'});
  response.end(body ? `<!doctype html><html><head></head><body>${body}</body></html>` : 'missing');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let passed = 0;
const pass = name => { passed += 1; console.log(`PASS: ${name}`); };

// ---- what counts as a link that opens a tab ----
const opens = [
  [{target: '_blank'}, true, 'a _blank link opens one'],
  [{target: '  _BLANK '}, true, 'case and spaces do not matter'],
  [{}, false, 'no target: same tab'],
  [{target: ''}, false, 'empty target: same tab'],
  [{target: '_self'}, false, '_self'],
  [{target: '_parent'}, false, '_parent'],
  [{target: '_top'}, false, '_top'],
  [{baseTarget: '_blank'}, true, 'the page-wide target applies to a link with none'],
  [{target: '_self', baseTarget: '_blank'}, false, "the link's own target wins over the page-wide one"],
  [{baseTarget: '_self'}, false, 'page-wide _self'],
  [{target: '_blank', download: true}, false, 'a download opens no tab'],
  [{target: 'preview', frameNames: ['preview']}, false, 'a name that belongs to a frame loads into it'],
  [{target: 'preview', frameNames: ['other']}, true, 'a name that is no frame here opens a window'],
  [{target: 'preview', frameNames: ['PREVIEW']}, false, 'frame names compare without case']
];
for (const [facts, expected, name] of opens) {
  assert.equal(targetOpensNewContext(facts), expected, name);
}
assert.equal(targetOpensNewContext(), false, 'no facts: no tab');
pass(`${opens.length + 1} target rules`);

// ---- waiting ends as soon as the condition holds ----
{
  let ready = false;
  setTimeout(() => { ready = true; }, 120);
  const started = Date.now();
  assert.equal(await waitUntil(() => ready, 3000), true);
  assert.ok(Date.now() - started < 1500, 'ends when the condition holds, not at the bound');
  assert.equal(await waitUntil(() => false, 150), false, 'gives up at the bound');
  pass('waiting ends with the condition and gives up at the bound');
}

const browser = await chromium.launch({headless: true});
const realFetch = globalThis.fetch; const realLog = console.log;
try {
  // The live reader says no, rather than failing, when it cannot read the page.
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base + '/late');
    assert.equal(await linkOpensNewContext(page, 'e1'), false, 'no observation: no');
    await context.close();
    pass('unreadable page: no tab expected');
  }

  const cases = [
    {name: 'late tab from a _blank link is followed', start: '/late', expect: 'verified_complete', final: '/new', tabs: 2},
    {name: 'late tab from a page-wide target is followed', start: '/late-base', expect: 'verified_complete', final: '/new', tabs: 2},
    {name: 'same-tab link is unchanged', start: '/same', ask: 'Click the "Click Here" link.', expect: 'verified_complete', final: '/new', tabs: 1},
    // The link promises a tab and none comes: nothing may be claimed.
    {name: 'a tab that never opens is not claimed', start: '/never', expect: 'not_complete', final: '/never', tabs: 1}
  ];
  for (const c of cases) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base + c.start);
    let calls = 0;
    globalThis.fetch = async (_url, request) => {
      const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
      calls += 1;
      const reply = action => ({ok: true, json: async () => ({message: {content: JSON.stringify(action)}})});
      if (calls > 1) return reply({ref: '', operation: 'done', value: ''});
      const element = (payload.availableElements ?? []).find(item => /Click Here/.test(String(item.label ?? '')));
      assert.ok(element, `${c.name}: the planner is shown the link`);
      return reply({ref: element.ref, operation: 'click', value: ''});
    };
    console.log = () => {};
    let result;
    try {
      result = await executeNaturalLanguageTask(page,
        c.ask ?? 'Click the "Click Here" link to open the new window.',
        {orchestratorOptions: {agentOptions: {maxSteps: 4}}});
    } finally { console.log = realLog; }
    const run = result.execution?.result ?? {};
    if (c.expect === 'not_complete') {
      assert.notEqual(result.status, 'verified_complete', `${c.name}: ${run.reason ?? ''}`);
    } else {
      assert.equal(result.status, c.expect, `${c.name}: ${run.reason ?? ''}`);
    }
    assert.equal(String(run.finalUrl ?? '').replace(base, ''), c.final, `${c.name}: page in front at the end`);
    assert.equal(context.pages().filter(item => !item.isClosed()).length, c.tabs, `${c.name}: tabs open`);
    await context.close();
    pass(`${c.name} -> ${result.status}`);
  }
  console.log(`direct-instruction-latepopup: ${passed} groups passed`);
} finally {
  globalThis.fetch = realFetch; console.log = realLog;
  await browser.close();
  server.close();
}
