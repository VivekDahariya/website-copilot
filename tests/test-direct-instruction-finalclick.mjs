// "Hover over the Support menu and click the Contact desk link": once the last
// step (a plainly named click) has been made, the planner is not asked for
// another action; it had been clicking the page's own "Contact" link and
// leaving the page it reached. The completion check still decides: a run that
// never did the earlier part (the hover) is not accepted. Real browser, local
// server, scripted model.
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
import { finalNamedClickTarget } from '../src/agent/local-reasoner.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;

// 1. The parser: the last part, only when it is a plainly named click and no click came before it.
const targets = {
  'Hover over the Support menu and click the Contact desk link.': 'contact desk',
  'Hover over Menu and then click the Help button': 'help',
  'Fill the name field and click Send message': 'send message',
  'Click A, then click B': null,
  'Click the Sport link': null,
  'Click the Terms and Conditions link': null,
  'Scroll down and tell me the price': null,
  'Click Home and hover Menu': null,
  'Hover over the menu and click the first link': null,
  'Hover over the menu and click every link': null
};
for (const [text, expected] of Object.entries(targets)) assert.equal(finalNamedClickTarget(text), expected, text);
console.log('PASS: parser');

const nav = '<nav><a href="/">Home</a> <a href="/contact">Contact</a></nav>';
const pages = {
  '/menu': `<title>Help</title>${nav}<h1>Help</h1><style>.menu ul{display:none;margin:0;padding:0}.menu:hover ul{display:block}</style>` +
    '<div class="menu"><button type="button">Support menu</button><ul><li><a href="/desk">Contact desk</a></li></ul></div>',
  '/always': `<title>Help</title>${nav}<h1>Help</h1><p><a href="/desk">Contact desk</a></p>`,
  '/desk': `<title>Contact desk</title>${nav}<h1>Contact desk</h1><p>Open on weekdays.</p>`,
  '/contact': `<title>Contact</title>${nav}<h1>Contact us</h1><p>Write to us.</p>`,
  '/': `<title>Home</title>${nav}<h1>Home</h1>`
};
const server = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(pages[request.url.split('?')[0]] ?? '<title>No</title>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const realFetch = globalThis.fetch; const realLog = console.log;

async function run(start, instruction, script) {
  let calls = 0;
  globalThis.fetch = async (_url, request) => {
    let payload = null;
    try { payload = JSON.parse(JSON.parse(request.body).messages[1].content); } catch { /* not a planner request */ }
    if (!Array.isArray(payload?.availableElements)) return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
    const step = script[calls++];
    const reply = action => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(action) } }) });
    if (!step) return reply({ ref: '', operation: 'done', value: '' });
    const element = payload.availableElements.find(item => step[0].test(String(item.label ?? '')));
    assert.ok(element, `the planner is shown ${step[0]}`);
    return reply({ ref: element.ref, operation: step[1], value: '' });
  };
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(base + start);
  console.log = () => {};
  let result;
  try { result = await executeNaturalLanguageTask(page, instruction, { orchestratorOptions: { agentOptions: { maxSteps: 6 } } }); }
  finally { console.log = realLog; }
  const path = new URL(page.url()).pathname;
  await context.close();
  return { result, calls, path };
}

try {
  const task = 'Hover over the Support menu and click the Contact desk link.';
  // 2. Hover, then the named click: finished at once, on the page the click reached. The script
  // holds a third step (clicking "Contact") that must never be asked for.
  {
    const r = await run('/menu', task, [[/Support menu/, 'hover'], [/^Contact desk$/, 'click'], [/^Contact$/, 'click']]);
    assert.equal(r.result.status, 'verified_complete', JSON.stringify(r.result.execution?.result?.reason ?? r.result.reason));
    assert.equal(r.path, '/desk', 'the run stays on the page the named click reached');
    assert.equal(r.calls, 2, 'the planner is not asked again after the named click');
    console.log('PASS: hover then named click is finished at once');
  }
  // 3. The named click without the hover: the proposal is made, the completion check refuses it.
  {
    const r = await run('/always', task, [[/^Contact desk$/, 'click']]);
    assert.notEqual(r.result.status, 'verified_complete', 'no hover was made, so the request is not complete');
    console.log('PASS: no hover, no completion');
  }
  // 4. Unchanged: a lone named click and a run that has not clicked the named control yet.
  {
    const r = await run('/menu', task, [[/Support menu/, 'hover'], [/^Home$/, 'click'], [/^Support menu/, 'hover'], [/^Contact desk$/, 'click']]);
    assert.ok(r.calls >= 3, 'a click on another control does not end the run');
    console.log('PASS: another control does not end the run');
  }
  console.log('direct-instruction-finalclick: 4 groups passed');
} finally {
  globalThis.fetch = realFetch; console.log = realLog;
  await browser.close();
  server.close();
}
