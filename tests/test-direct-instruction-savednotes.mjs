// Notes kept across runs. The dashboard keeps them in the browser tab and sends
// them with each task; the server and the executor treat them as untrusted. A
// request to see them is answered from the notes alone: no website, no model.
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
import {
  sanitizeSavedNotes, mergeSavedNotes, recallRequest, recallAnswer, withSavedNotes, forgetRequest, forgetNotes,
  MAX_SAVED_NOTES, MAX_NOTE_CHARS
} from '../src/agent/notes.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;

let passed = 0;
const pass = name => { passed += 1; console.log(`PASS: ${name}`); };

// ---- what the browser may send back ----
const good = { text: 'help@acme.test', url: 'http://127.0.0.1:1/a', title: 'Support' };
assert.deepEqual(sanitizeSavedNotes([good]), [good]);
assert.deepEqual(sanitizeSavedNotes('not a list'), []);
assert.deepEqual(sanitizeSavedNotes(null), []);
assert.deepEqual(sanitizeSavedNotes([null, 7, 'text', { text: 5 }, {}]), [], 'malformed entries are dropped');
assert.deepEqual(sanitizeSavedNotes([{ text: 'password: hunter2' }, { text: '123-45-6789' }, { text: '4111 1111 1111 1111' }]), [], 'secrets are dropped');
assert.deepEqual(sanitizeSavedNotes([{ text: 'ab' }, { text: 'x'.repeat(MAX_NOTE_CHARS + 1) }]), [], 'too short or too long');
assert.equal(sanitizeSavedNotes([good, { ...good, text: 'HELP@acme.test' }]).length, 1, 'the same text once, case aside');
assert.equal(sanitizeSavedNotes([{ text: 'x note', url: 'javascript:alert(1)' }])[0].url, '', 'a script address is dropped');
assert.equal(sanitizeSavedNotes([{ text: 'x note', url: 'http://user:pw@host.test/' }])[0].url, '', 'an address with a login is dropped');
assert.equal(sanitizeSavedNotes([{ text: 'x note', url: 'http://h.test/' + 'a'.repeat(400) }])[0].url, '', 'an over-long address is dropped');
assert.equal(sanitizeSavedNotes([{ text: 'x note', title: 'T'.repeat(500) }])[0].title.length, 120, 'titles are cut');
assert.deepEqual(Object.keys(sanitizeSavedNotes([{ ...good, extra: 'x', step: 4 }])[0]), ['text', 'url', 'title'], 'only the three fields are kept');
const many = Array.from({ length: MAX_SAVED_NOTES + 20 }, (_, index) => ({ text: `note number ${index}` }));
const capped = sanitizeSavedNotes(many);
assert.equal(capped.length, MAX_SAVED_NOTES);
assert.equal(capped.at(-1).text, `note number ${MAX_SAVED_NOTES + 19}`, 'the newest are kept');
pass('saved notes from the browser are checked again');

// ---- merging what a run took ----
assert.deepEqual(mergeSavedNotes([good], [{ text: 'Acme Studio', url: 'http://127.0.0.1:1/', title: 'Home', step: 1 }]).map(n => n.text), ['help@acme.test', 'Acme Studio']);
assert.deepEqual(mergeSavedNotes([good], [{ text: 'help@acme.test' }]).map(n => n.text), ['help@acme.test'], 'a repeat is kept once');
assert.deepEqual(mergeSavedNotes(undefined, undefined), []);
assert.deepEqual(withSavedNotes({ status: 'x', notes: [{ text: 'new text here' }] }, [good]).savedNotes.map(n => n.text), ['help@acme.test', 'new text here']);
assert.deepEqual(withSavedNotes({ status: 'x' }, [good]).savedNotes, [good], 'a run that took no note keeps the saved ones');
pass('a run adds its notes to the saved ones');

// ---- which instructions only ask to see the notes ----
for (const text of ['Show my saved notes.', 'List my notes.', 'What notes have I saved?', 'What did I note earlier?',
  'Tell me the email I noted earlier.', 'What is in my notes?', 'Display the notes I saved about pricing.', 'What was the price I noted?']) {
  assert.equal(recallRequest(text), true, `recall: ${text}`);
}
for (const text of ['Open the About page and show my saved notes.', 'Click Pricing.', 'Note the price and show my notes.',
  'Go to example.org and list my notes.', 'Show my notes on https://example.org/', 'Tell me the revenue.',
  'Click the "Show my notes" button.', 'Read the note on the page.', 'Fill the form with my notes.']) {
  assert.equal(recallRequest(text), false, `not a recall: ${text}`);
}
pass('which instructions only ask to see the saved notes');

// ---- the answer is the notes, as saved ----
const notes = [
  { text: 'help@acme.test', url: 'http://127.0.0.1:1/docs/guide', title: 'Guide' },
  { text: 'Acme Studio', url: 'http://127.0.0.1:1/', title: 'Home' },
  { text: '$19 per month', url: 'http://127.0.0.1:1/pricing', title: 'Pricing - Acme' }
];
const all = recallAnswer('Show my saved notes.', notes);
assert.equal(all.shown.length, 3);
assert.match(all.answer, /^Saved notes \(3\):\n- help@acme\.test \(127\.0\.0\.1:1\)\n- Acme Studio/);
const some = recallAnswer('Show the notes I saved about pricing.', notes);
assert.deepEqual(some.shown.map(n => n.text), ['$19 per month'], 'the notes that mention the words');
assert.match(some.answer, /^Saved notes that mention "pricing" \(1 of 3\):/);
const none = recallAnswer('Show my notes about invoices.', notes);
assert.equal(none.shown.length, 3, 'nothing matches: all are listed, and it says so');
assert.match(none.answer, /^No saved note mentions "invoice"\. All 3 saved notes:/);
const empty = recallAnswer('Show my saved notes.', []);
assert.deepEqual(empty.shown, []);
assert.match(empty.answer, /^No notes are saved in this browser tab/);
assert.ok(!/tulip/.test(recallAnswer('Show my notes.', [{ text: 'password: tulip-77' }, ...notes]).answer), 'a secret is never shown');
pass('the answer lists the saved notes exactly as saved');

// ---- which instructions only ask to forget saved notes ----
for (const text of ['Forget my saved notes.', 'Delete all my notes.', 'Clear my notes.', 'Forget my saved notes about pricing.',
  'Remove the notes I saved earlier.', 'Forget everything I noted.', 'Erase my earlier notes.', 'Stop keeping my notes.']) {
  assert.equal(forgetRequest(text), true, `forget: ${text}`);
}
for (const text of ['Clear the notes field on this page.', 'Clear my notes field.', 'Delete the notes.', 'Delete my account.',
  'Remove the Notes link.', 'Open the page and delete my notes.', 'Show my notes and delete them.', 'Note the price and forget my notes.',
  'Click the "Forget my notes" button.', 'Forget the password.', 'Delete the note on the page.', 'Delete my notes on the page.',
  'Show my saved notes.', 'What notes have I saved?']) {
  assert.equal(forgetRequest(text), false, `not a forget: ${text}`);
}
pass('which instructions only ask to forget saved notes');

// ---- what is forgotten ----
const everything = forgetNotes('Forget my saved notes.', notes);
assert.deepEqual(everything.kept, []);
assert.equal(everything.removed.length, 3);
assert.match(everything.answer, /^Forgot 3 notes:\n- help@acme\.test/);
assert.match(everything.answer, /0 notes are still saved\.$/);
const topic = forgetNotes('Forget my saved notes about pricing.', notes);
assert.deepEqual(topic.removed.map(n => n.text), ['$19 per month']);
assert.deepEqual(topic.kept.map(n => n.text), ['help@acme.test', 'Acme Studio']);
assert.match(topic.answer, /^Forgot 1 note:\n- \$19 per month/);
const noMatch = forgetNotes('Forget my notes about invoices.', notes);
assert.deepEqual(noMatch.removed, [], 'nothing matches: nothing goes');
assert.equal(noMatch.kept.length, 3, 'and every note stays');
assert.match(noMatch.answer, /^No saved note mentions "invoice", so nothing was forgotten\. 3 notes are still saved\./);
const bothWords = forgetNotes('Forget my notes about pricing and acme.', notes);
assert.deepEqual(bothWords.removed.map(n => n.text), ['$19 per month'], 'a note must mention every word: "Acme" is in the title of the pricing note only');
const nothingSaved = forgetNotes('Forget my saved notes.', []);
assert.deepEqual(nothingSaved.removed, []);
assert.match(nothingSaved.answer, /nothing to forget/);
assert.deepEqual(withSavedNotes({ status: 'notes_forgotten', keptNotes: [notes[0]] }, notes).savedNotes, [notes[0]], 'the notes to keep are the ones left, not the ones sent');
assert.deepEqual(withSavedNotes({ status: 'notes_forgotten', keptNotes: [] }, notes).savedNotes, [], 'forgetting all leaves none');
pass('forgetting removes what the words select and says what went');

// ---- the real executor ----
const pages = {
  '/': '<title>Support - Acme</title><h1>Support</h1><p>Write to help@acme.test for help.</p><a href="/pricing">Pricing</a>',
  '/pricing': '<title>Pricing - Acme</title><h1>Pricing</h1><p>The Basic plan costs $19 per month.</p>'
};
const server = http.createServer((request, response) => {
  const body = pages[request.url];
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html' });
  response.end(body ? `<!doctype html><html><body>${body}</body></html>` : 'missing');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const realFetch = globalThis.fetch; const realLog = console.log;
let modelCalls = 0;
const scripted = script => async (_url, request) => {
  modelCalls += 1;
  const step = script[modelCalls - 1];
  const reply = action => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(action) } }) });
  return reply(step ? { ref: '', operation: 'note', value: step } : { ref: '', operation: 'done', value: '' });
};
async function run(instruction, { start = null, saved, script = [] } = {}) {
  const page = await (await browser.newContext()).newPage();
  if (start) await page.goto(base + start);
  modelCalls = 0;
  globalThis.fetch = scripted(script);
  console.log = () => {};
  try {
    const result = await executeNaturalLanguageTask(page, instruction, {
      ...(saved !== undefined ? { savedNotes: saved } : {}),
      urlLess: !start,
      orchestratorOptions: { agentOptions: { maxSteps: 6 } }
    });
    return { result, page, calls: modelCalls };
  } finally { console.log = realLog; globalThis.fetch = realFetch; }
}
try {
  // 1. A run takes a note; the result carries the notes to keep.
  const first = await run('Note the support email address on this page.', { start: '/', script: ['help@acme.test'] });
  assert.equal(first.result.status, 'verified_complete');
  assert.deepEqual(first.result.savedNotes.map(n => [n.text, n.url.replace(base, '')]), [['help@acme.test', '/']]);
  assert.deepEqual(Object.keys(first.result.savedNotes[0]), ['text', 'url', 'title']);
  pass('a run returns the notes to keep');

  // 2. A later run, with those notes sent back, adds to them.
  const second = await run('Click the Pricing link, then note the plan price.', {
    start: '/', saved: first.result.savedNotes, script: []
  });
  // (the scripted model only says done: no click is possible, so no new note)
  assert.deepEqual(second.result.savedNotes.map(n => n.text), ['help@acme.test'], 'a run without a note keeps the saved ones');
  const third = await run('Note the plan price on this page.', { start: '/pricing', saved: first.result.savedNotes, script: ['$19 per month'] });
  assert.equal(third.result.status, 'verified_complete');
  assert.deepEqual(third.result.savedNotes.map(n => n.text), ['help@acme.test', '$19 per month'], 'the saved note and the new one');
  pass('later runs add to the saved notes');

  // 3. Seeing the notes needs no website and no model.
  const seen = await run('Show my saved notes.', { saved: third.result.savedNotes });
  assert.equal(seen.result.status, 'notes_recalled');
  assert.equal(seen.calls, 0, 'no model call');
  assert.equal(seen.page.url(), 'about:blank', 'no website was opened');
  assert.match(seen.result.answer, /help@acme\.test/);
  assert.match(seen.result.answer, /\$19 per month/);
  assert.equal(seen.result.executed, false);
  assert.deepEqual(seen.result.savedNotes.map(n => n.text), ['help@acme.test', '$19 per month'], 'seeing them changes nothing');
  pass('the saved notes are listed without a website or a model');

  // 4. With none saved, the answer says so.
  const nothing = await run('What notes have I saved?', { saved: [] });
  assert.equal(nothing.result.status, 'notes_recalled');
  assert.match(nothing.result.answer, /No notes are saved/);
  assert.deepEqual(nothing.result.savedNotes, []);
  const unsent = await run('What notes have I saved?');
  assert.match(unsent.result.answer, /No notes are saved/, 'no saved notes sent');
  pass('with no saved notes the answer says so');

  // 5. A page that was altered cannot make the agent show a secret or a script address.
  const tampered = await run('List my saved notes.', { saved: [
    { text: 'password: tulip-77-xray', url: 'http://127.0.0.1:1/vault' },
    { text: 'help@acme.test', url: 'javascript:alert(1)' }
  ] });
  assert.ok(!/tulip/.test(tampered.result.answer), 'no secret in the answer');
  assert.deepEqual(tampered.result.savedNotes, [{ text: 'help@acme.test', url: '', title: '' }], 'and none sent back');
  pass('altered saved notes are cleaned before use');

  // 5b. Forgetting needs no website and no model, and touches only the saved notes.
  const forgotAll = await run('Forget my saved notes.', { saved: third.result.savedNotes });
  assert.equal(forgotAll.result.status, 'notes_forgotten');
  assert.equal(forgotAll.calls, 0, 'no model call');
  assert.equal(forgotAll.page.url(), 'about:blank', 'no website was opened');
  assert.deepEqual(forgotAll.result.savedNotes, [], 'the notes to keep: none');
  assert.match(forgotAll.result.answer, /Forgot 2 notes:/);
  const forgotOne = await run('Forget my saved notes about pricing.', { saved: [
    ...third.result.savedNotes, { text: 'Basic plan page', url: base + '/pricing', title: 'Pricing - Acme' }] });
  assert.equal(forgotOne.result.status, 'notes_forgotten');
  assert.deepEqual(forgotOne.result.savedNotes.map(n => n.text), ['help@acme.test'], 'the notes that mention the word (in their text or the title of their page) go, the others stay');
  const keptAll = await run('Forget my saved notes about invoices.', { saved: third.result.savedNotes });
  assert.deepEqual(keptAll.result.savedNotes.map(n => n.text), ['help@acme.test', '$19 per month'], 'no match: nothing is forgotten');
  assert.match(keptAll.result.answer, /nothing was forgotten/);
  pass('forgetting is carried out without a website or a model');

  // 5c. A task that does something else too does not forget, and does not claim to.
  const mixedForget = await run('Open the Pricing page and forget my saved notes.', { start: '/', saved: first.result.savedNotes });
  assert.notEqual(mixedForget.result.status, 'notes_forgotten');
  assert.notEqual(mixedForget.result.status, 'verified_complete', 'it did not do what it was asked, so it must not say so');
  assert.deepEqual(mixedForget.result.savedNotes.map(n => n.text), ['help@acme.test'], 'the notes were not touched');
  pass('a task that asks for more than forgetting does not forget, and does not claim success');

  // 6. A task that also does something goes through the browser, not the recall.
  const mixed = await run('Open the Pricing page and show my saved notes.', { start: '/', saved: first.result.savedNotes });
  assert.notEqual(mixed.result.status, 'notes_recalled', 'a task that also opens a page is not only a recall');
  assert.ok(mixed.calls > 0, 'it went to the planner');
  pass('a task that asks for more than the notes is not a recall');
} finally {
  globalThis.fetch = realFetch; console.log = realLog;
  await browser.close(); server.close();
}
console.log(`savednotes: ${passed} groups passed`);
