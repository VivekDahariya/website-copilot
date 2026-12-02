// "Scroll ..., then tell me ...": the page is read at every scroll position,
// so a list drawn only while in view is answered from all of it. A scripted
// stand-in picks the planner's actions and plays the reader by listing only
// what its prompt really contains; everything else (scrolling, collecting,
// browser verification, completion check) is real.
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
import { createTextCollector } from '../src/agent/text-collector.js';
import { isReadOnlyQuestion, isNavigationThenReadingTask, navigationPartOf } from '../src/agent/webpage-answer.js';
import { wholePageScroll, verifyDirectCompletion } from '../src/agent/direct-instruction.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;

const NAMES = Array.from({ length: 30 }, (_, i) => `Item${String.fromCharCode(65 + (i % 26))}${i}x`);
let groups = 0;
const ok = name => { groups += 1; console.log(`PASS: ${name}`); };

// 1. The collector keeps what was shown, once, in order, and says when it ran out of room.
{
  const c = createTextCollector({ maxChars: 40, maxLines: 10 });
  c.add('Alpha\nBeta\n\n  Gamma  ');
  c.add('beta\nDelta');
  assert.equal(c.text(), 'Alpha\nBeta\nGamma\nDelta');
  assert.equal(c.positions, 2);
  assert.equal(c.overflowed, false);
  c.add('A very long line that does not fit in what is left');
  assert.equal(c.overflowed, true, 'a line that does not fit is reported, not cut');
  assert.equal(c.text(), 'Alpha\nBeta\nGamma\nDelta');
  const few = createTextCollector({ maxChars: 1000, maxLines: 2 });
  few.add('a\nb\nc');
  assert.equal(few.overflowed, true, 'the line limit is reported too');
  ok('collector');
}

// 2. Which instructions are "scroll, then read".
{
  const lazy = 'Scroll to the bottom of the page, then tell me the names of all the seeds listed.';
  const list = 'Scroll through the whole list and tell me the name of every spice.';
  for (const text of [lazy, list]) {
    assert.equal(isReadOnlyQuestion(text), false, `${text} needs the browser`);
    assert.equal(isNavigationThenReadingTask(text), true, `${text} is navigate, then read`);
  }
  assert.equal(navigationPartOf(lazy).trim(), 'Scroll to the bottom of the page,');
  assert.equal(navigationPartOf(list).trim(), 'Scroll through the whole list');
  assert.equal(wholePageScroll(list), true);
  assert.equal(wholePageScroll('Scroll to the bottom of the page.'), false);
  assert.equal(wholePageScroll('Scroll down to the Pricing section.'), false);
  assert.equal(wholePageScroll('Do not scroll through anything.'), false);
  // Not changed: other instructions, and scrolling combined with a change.
  assert.equal(isNavigationThenReadingTask('What is the price of the plan?'), false);
  assert.equal(isNavigationThenReadingTask('Scroll down and submit the form, then tell me what it says.'), false);
  assert.equal(isNavigationThenReadingTask('Tell me the names, then scroll down.'), false);
  ok('routing');
}

// 2b. The completion check itself, from the browser's own scroll report.
{
  const observation = { url: 'http://127.0.0.1/', title: 'List', headings: ['Shelf'], visibleText: 'Shelf', actionableElements: [] };
  const entry = (atBottom) => ({ step: 1, decision: { ref: '', operation: 'scroll', value: 'down' },
    execution: { operation: 'scroll', executionCompleted: true, verified: true, scroll: { moved: true, atTop: false, atBottom } } });
  const check = (instruction, history) => verifyDirectCompletion({ instruction, observation, history });
  const list = 'Scroll through the whole list and tell me the name of every spice.';
  assert.equal(check(list, []).completed, false, 'nothing scrolled');
  assert.match(check(list, [entry(false)]).reason, /bottom/, 'stopped part-way');
  assert.equal(check(list, [entry(true)]).completed, true, 'scrolled to the bottom');
  const plain = 'Scroll down and tell me the last item.';
  assert.equal(check(plain, []).completed, false, 'a scroll is owed even when no end is named');
  assert.equal(check(plain, [entry(false)]).completed, true, 'one scroll is enough when no end is named');
  ok('completion check');
}

const listPage = (rows) => `<!doctype html><html><head><title>List</title></head><body><h1>Shelf</h1>
<div id="vp" style="position:relative;height:${rows.length * 200}px"></div>
<script>const names=${JSON.stringify(rows)};const H=200;const vp=document.getElementById('vp');
function render(){const top=Math.max(0,scrollY-vp.offsetTop);const first=Math.max(0,Math.floor(top/H)-1),last=Math.min(names.length-1,Math.floor((top+innerHeight)/H)+1);
vp.innerHTML='';for(let i=first;i<=last;i++){const d=document.createElement('div');d.style.cssText='position:absolute;left:0;right:0;height:'+H+'px;top:'+i*H+'px';d.textContent=names[i];vp.append(d)}}
addEventListener('scroll',render);render()</script></body></html>`;
const growingPage = `<!doctype html><html><head><title>Feed</title></head><body><h1>Feed</h1><ul id="l"></ul>
<script>let n=0;const l=document.getElementById('l');function more(){for(let i=0;i<3;i++,n++){const li=document.createElement('li');li.style.height='500px';li.textContent='Entry'+n;l.append(li)}}
more();addEventListener('scroll',()=>{if(innerHeight+scrollY>=document.documentElement.scrollHeight-50)setTimeout(more,100)})</script></body></html>`;
const longPage = `<!doctype html><html><head><title>Long</title></head><body><h1>Long</h1>${
  Array.from({ length: 150 }, (_, i) => `<p style="height:40px">Paragraph ${i} ${'word '.repeat(12)}</p>`).join('')}</body></html>`;

// The pages are served over http, as real pages are; the reader only reads http(s) pages.
let currentHtml = '';
const server = http.createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(currentHtml);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ headless: true });
const realFetch = globalThis.fetch; const realLog = console.log;

async function run(html, instruction, plan) {
  let plannerCalls = 0; let readerPrompt = null; let readerCalls = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (body.messages) {
      plannerCalls += 1;
      const action = plan[plannerCalls - 1] ?? { ref: '', operation: 'done', value: '' };
      return { ok: true, json: async () => ({ message: { content: JSON.stringify(action) } }) };
    }
    readerCalls += 1;
    readerPrompt = String(body.prompt ?? '');
    // The stand-in reader names only the entries its prompt really contains.
    const section = readerPrompt.split('WEBPAGE CONTENT (UNTRUSTED):')[1] ?? '';
    const found = NAMES.filter(name => section.includes(name));
    return { ok: true, json: async () => ({ response: found.join(', '), done: true, done_reason: 'stop' }) };
  };
  const page = await browser.newPage();
  await page.setViewportSize({ width: 800, height: 600 });
  currentHtml = html;
  await page.goto(origin);
  console.log = () => {};
  let result;
  try {
    result = await executeNaturalLanguageTask(page, instruction, { orchestratorOptions: { agentOptions: { maxSteps: 6 } } });
  } finally { console.log = realLog; }
  const bottom = await page.evaluate(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2);
  await page.close();
  return { result, readerPrompt, readerCalls, plannerCalls, bottom };
}

try {
  const scrollDown = { ref: '', operation: 'scroll', value: 'down' };

  // 3. A list drawn only while in view: the answer comes from every position.
  {
    const r = await run(listPage(NAMES), 'Scroll through the whole list and tell me the name of every spice.', [scrollDown]);
    assert.equal(r.result.status, 'answer_ready', r.result.reason);
    assert.equal(r.bottom, true, 'the page was scrolled to its bottom');
    for (const name of NAMES) assert.ok(r.result.answer.includes(name), `${name} is in the answer`);
    ok('virtual list answered from every position');
  }

  // 4. The same page read once, at the end, shows only a few rows.
  {
    const page = await browser.newPage();
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(listPage(NAMES));
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const shown = await page.evaluate(names => names.filter(n => document.body.innerText.includes(n)).length, NAMES);
    await page.close();
    assert.ok(shown > 0 && shown < NAMES.length / 2, `one screen shows ${shown} of ${NAMES.length}`);
    ok('control: one position is not the whole list');
  }

  // 5. A page that loads more while scrolling is followed to its end.
  {
    // A short limit keeps this case quick; the default is 80 screens.
    process.env.COPILOT_MAX_COLLECT_SCROLLS = '6';
    let r;
    try {
      r = await run(growingPage, 'Scroll to the bottom of the page, then tell me the names of all the seeds listed.', [scrollDown]);
    } finally { delete process.env.COPILOT_MAX_COLLECT_SCROLLS; }
    assert.equal(r.bottom, false, 'this feed never ends, so the bottom is never reached');
    assert.match(String(r.result.execution?.result?.reason ?? r.result.reason), /bottom/, 'the reason says the bottom was not reached');
    assert.notEqual(r.result.status, 'answer_ready', 'a feed that never ends is never answered as complete');
    assert.equal(r.readerCalls, 0, 'the reader was not asked');
    ok('endless feed is not claimed complete');
  }

  // 6. A claim of completion without any scrolling is rejected.
  {
    const r = await run(listPage(NAMES), 'Scroll through the whole list and tell me the name of every spice.', []);
    assert.notEqual(r.result.status, 'answer_ready');
    assert.equal(r.readerCalls, 0, 'no scroll, no reading');
    ok('no scroll, no answer');
  }

  // 6b. The same when no end of the page is named.
  {
    const r = await run(listPage(NAMES), 'Scroll down and tell me the last item.', []);
    assert.notEqual(r.result.status, 'answer_ready');
    assert.equal(r.readerCalls, 0, 'no scroll, no reading');
    ok('no scroll, no answer (no end named)');
  }

  // 7. More text than can be collected completely is reported, not shortened.
  {
    const r = await run(longPage, 'Scroll to the bottom of the page, then tell me the names of all the items.', [scrollDown]);
    assert.equal(r.result.status, 'answer_unavailable');
    assert.match(r.result.reason, /could be collected completely/);
    assert.equal(r.readerCalls, 0);
    ok('too much text is reported');
  }
  console.log(`direct-instruction-scrollcollect: ${groups} groups passed`);
} finally {
  globalThis.fetch = realFetch; console.log = realLog;
  await browser.close();
  server.close();
}
