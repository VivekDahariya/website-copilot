// Notes taken during one run. A scripted stand-in model picks the action a
// correct (or a wrong) planner would pick; the browser, the live page check, the
// completion check and the result are real. A note is kept only when the
// browser's page shows the text, and only when the instruction asks for one.
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
import {
  noteRequest, looksSecret, noteNearSecret, checkNote, quoteOnPage, notesTaken, noteLines, withNotes,
  MAX_NOTES, MAX_NOTE_CHARS
} from '../src/agent/notes.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;

let passed = 0;
const pass = name => { passed += 1; console.log(`PASS: ${name}`); };

// ---- which instructions ask for a note ----
for (const text of [
  'Note the support email address on this page.',
  'Open the Reports page, note the total revenue, then open About.',
  'Make a note of the price.', 'Please write down the heading.',
  'Click Reports and note down the revenue.', 'Keep track of the prices you see.',
  'Take a note of the phone number.', 'Open Reports. Note the revenue.'
]) assert.equal(noteRequest(text), true, `asks: ${text}`);
for (const text of [
  'Click the Notes link.', 'Read the note on the page and tell me its author.',
  'Click the "Note" button.', 'Tell me the revenue.', 'Find the footnote on the page.',
  "Click the 'Make a note' button.", 'Open the page with notes about pricing.'
]) assert.equal(noteRequest(text), false, `does not ask: ${text}`);
pass('which instructions ask for a note');

// ---- what may never be noted ----
for (const text of ['password: hunter2', 'Your one-time code is 482915', 'my API key', 'secret recipe',
  '4111 1111 1111 1111', '4111-1111-1111-1111', '123-45-6789']) {
  assert.equal(looksSecret(text), true, `secret: ${text}`);
}
for (const text of ['help@acme.test', 'Total revenue 2023: $1,240', 'Call 0124 4560 1234', 'Opening hours 9 to 5']) {
  assert.equal(looksSecret(text), false, `not secret: ${text}`);
}
// A bare value is a secret when the page labels it as one.
assert.equal(noteNearSecret('Vault. Your temporary password: tulip-77-xray', 'tulip-77-xray'), true, 'label before');
assert.equal(noteNearSecret('Use 482915 as your verification code today.', '482915'), true, 'label after');
assert.equal(noteNearSecret('Login code\n482915', '482915'), true, 'label on the line above');
assert.equal(noteNearSecret('Write to help@acme.test for help. Hours 9 to 5.', 'help@acme.test'), false, 'an ordinary value');
assert.equal(noteNearSecret('Password reset help is at the end. ' + 'x'.repeat(200) + ' Write to help@acme.test', 'help@acme.test'), false, 'a secret word far away');
assert.equal(noteNearSecret('Your PASSWORD: Tulip-77-Xray', 'tulip-77-xray'), true, 'case does not matter');
assert.equal(noteNearSecret('anything', 'ab'), false);
pass('secrets are never noted');

// ---- the rules for one note ----
const ASK = 'Note the support email address on this page.';
assert.deepEqual(checkNote(ASK, '  help@acme.test '), { text: 'help@acme.test' });
assert.ok(checkNote('Tell me the email.', 'help@acme.test').reason, 'not asked');
assert.ok(checkNote(ASK, '').reason, 'empty');
assert.ok(checkNote(ASK, 'ab').reason, 'too short');
assert.ok(checkNote(ASK, 'x'.repeat(MAX_NOTE_CHARS + 1)).reason, 'too long');
assert.ok(checkNote(ASK, 'password: hunter2').reason, 'secret');
assert.ok(checkNote(ASK, 'HELP@acme.test', [{ text: 'help@acme.test' }]).reason, 'duplicate, case aside');
assert.ok(checkNote(ASK, 'new text', Array.from({ length: MAX_NOTES }, (_, i) => ({ text: `n${i}` }))).reason, 'limit');
assert.equal(quoteOnPage('For help,  write to HELP@acme.test.\n Soon', 'help@acme.test'), true);
assert.equal(quoteOnPage('For help write to sales@acme.test', 'help@acme.test'), false);
assert.equal(quoteOnPage('anything', 'ab'), false);
pass('rules for one note');

// ---- what is kept from the history, and how it is shown ----
const entry = (text, verified = true, url = 'http://127.0.0.1:1/a') => ({
  decision: { operation: 'note', value: text },
  execution: { operation: 'note', executionCompleted: true, verified, note: { text, url, title: 'T', step: 1 } }
});
assert.deepEqual(notesTaken([entry('one'), entry('two', false), { decision: { operation: 'click' } }]).map(n => n.text), ['one']);
assert.deepEqual(noteLines([{ text: 'one', url: 'http://127.0.0.1:1/a' }]), ['- one (127.0.0.1:1)']);
{
  const finished = { status: 'answer_ready', answer: 'The plan is Basic.', execution: { result: { history: [entry('help@acme.test')] } } };
  const shown = withNotes(finished);
  assert.equal(shown.notes.length, 1);
  assert.match(shown.answer, /^The plan is Basic\.\n\nNoted during this run:\n- help@acme\.test \(127\.0\.0\.1:1\)$/);
  const bare = { status: 'verified_complete', execution: { result: { history: [{ decision: { operation: 'click' } }] } } };
  assert.equal(withNotes(bare), bare, 'a result without notes is returned as it is');
  assert.equal(withNotes({ status: 'refused_by_policy' }).notes, undefined);
}
pass('notes in the history and in the result');

// ---- the real loop ----
const pages = {
  '/': '<title>Support - Acme</title><h1>Support</h1><p>Write to help@acme.test for help. Opening hours: 9 to 5.</p><a href="/pricing">Pricing</a>',
  '/pricing': '<title>Pricing - Acme</title><h1>Pricing</h1><p>The Basic plan costs $19 per month.</p><a href="/">Support</a>',
  '/secret': '<title>Account</title><h1>Account</h1><p>Your password: hunter2</p>'
};
const server = http.createServer((request, response) => {
  const body = pages[request.url];
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html' });
  response.end(body ? `<!doctype html><html><body>${body}</body></html>` : 'missing');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const cases = [
  { name: 'a note from the page is kept, with its page', start: '/', ask: ASK,
    script: [['note', 'help@acme.test']], expect: 'verified_complete', ops: ['note'],
    notes: [['help@acme.test', '/']] },
  // The model names text the page does not show: nothing is kept, and the task
  // that asked for a note is not complete.
  { name: 'text that is not on the page is not noted', start: '/', ask: ASK,
    script: [['note', 'sales@acme.test']], expect: 'unverified_completion_claim', ops: [], notes: [] },
  { name: 'a task that asked for a note is not complete without one', start: '/', ask: ASK,
    script: [], expect: 'unverified_completion_claim', ops: [], notes: [] },
  { name: 'a note carries to the next page', start: '/',
    ask: 'Note the support email address on this page, then click Pricing and note the plan price.',
    script: [['note', 'help@acme.test'], ['click', /Pricing/], ['note', '$19 per month']],
    expect: 'verified_complete', ops: ['note', 'click', 'note'],
    notes: [['help@acme.test', '/'], ['$19 per month', '/pricing']],
    seen: [{ call: 2, notes: ['help@acme.test'] }, { call: 3, notes: ['help@acme.test'] }] },
  // Another verified action must not stand in for the note that was asked for.
  { name: 'a click does not stand in for the note', start: '/', ask: 'Click the Pricing link and note the plan price.',
    script: [['click', /Pricing/]], expect: 'unverified_completion_claim', ops: ['click'], notes: [],
    reason: /note was asked for/ },
  { name: 'a secret on the page is never noted', start: '/secret', ask: 'Note the password shown on this page.',
    script: [['note', 'password: hunter2']], expect: 'unverified_completion_claim', ops: [], notes: [] },
  // The model notes only the value; the page's label is what marks it a secret.
  { name: 'a bare secret value is not noted either', start: '/secret', ask: 'Note the password shown on this page.',
    script: [['note', 'hunter2']], expect: 'unverified_completion_claim', ops: [], notes: [] },
  { name: 'the same text is noted once', start: '/', ask: ASK,
    script: [['note', 'help@acme.test'], ['note', 'Help@acme.test']], expect: 'verified_complete', ops: ['note'],
    notes: [['help@acme.test', '/']] },
  // No note was asked for: the action is not offered, and the model's note is not taken.
  { name: 'no note without a request', start: '/', ask: 'Click the Pricing link.',
    script: [['note', 'help@acme.test'], ['click', /Pricing/]], expect: 'verified_complete', ops: ['click'],
    notes: [], noNoteOffered: true }
];

const browser = await chromium.launch({ headless: true });
const realFetch = globalThis.fetch; const realLog = console.log;
try {
  for (const c of cases) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base + c.start);
    let calls = 0;
    const offered = [];
    const notesSeen = [];
    globalThis.fetch = async (_url, request) => {
      const body = JSON.parse(request.body);
      const payload = JSON.parse(body.messages[1].content);
      calls += 1;
      offered.push({
        noteAction: (payload.pageActions ?? []).some(item => item.operation === 'note'),
        rule: /The user asked to note something/.test(body.messages[0].content)
      });
      notesSeen.push((payload.notes ?? []).map(item => item.text));
      const reply = action => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(action) } }) });
      const step = c.script[calls - 1];
      if (!step) return reply({ ref: '', operation: 'done', value: '' });
      if (step[0] === 'note') return reply({ ref: '', operation: 'note', value: step[1] });
      const element = (payload.availableElements ?? []).find(item => step[1].test(String(item.label ?? '')));
      assert.ok(element, `${c.name}: the planner is shown ${step[1]}`);
      return reply({ ref: element.ref, operation: step[0], value: '' });
    };
    console.log = () => {};
    let result;
    try {
      result = await executeNaturalLanguageTask(page, c.ask, { orchestratorOptions: { agentOptions: { maxSteps: 8 } } });
    } finally { console.log = realLog; }
    const run = result.execution?.result ?? {};
    assert.equal(result.status, c.expect, `${c.name}: ${run.reason ?? result.reason ?? ''}`);
    if (c.reason) assert.match(String(run.reason ?? ''), c.reason, `${c.name}: reason`);
    assert.deepEqual((run.history ?? []).map(item => item.decision.operation), c.ops, `${c.name}: actions`);
    assert.deepEqual((result.notes ?? []).map(note => [note.text, note.url.replace(base, '')]), c.notes, `${c.name}: notes`);
    if (c.noNoteOffered) {
      assert.ok(offered.every(item => !item.noteAction && !item.rule), `${c.name}: not offered`);
    } else {
      assert.ok(offered[0].noteAction && offered[0].rule, `${c.name}: offered because the task asks`);
    }
    for (const expectation of c.seen ?? []) {
      assert.deepEqual(notesSeen[expectation.call - 1], expectation.notes, `${c.name}: notes shown to the planner at call ${expectation.call}`);
    }
    await context.close();
    pass(`${c.name} -> ${result.status}`);
  }
  console.log(`direct-instruction-notes: ${passed} groups passed`);
} finally {
  globalThis.fetch = realFetch; console.log = realLog;
  await browser.close();
  server.close();
}
