// Notes kept across runs, through the real dashboard and server: the page keeps
// them in its tab (like the task history), sends them with a task only when it
// has some, stores what the server sends back for its own run, shows the answer
// to a request to see them, and loses them on a refresh. A secret or a script
// address planted among the stored notes is never shown or kept.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4800 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${PORT}`;
const child = spawn(process.execPath, ['src/ui/server.js'], {
  env: { ...process.env, PORT: String(PORT), COPILOT_HEADLESS: '1', OLLAMA_HOST: 'http://127.0.0.1:9' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
child.stdout.on('data', chunk => { serverLog += chunk; });
child.stderr.on('data', chunk => { serverLog += chunk; });
const stopServer = () => { try { child.kill('SIGKILL'); } catch {} };
process.on('exit', stopServer);
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(base + '/history')).ok) break; } catch {}
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(i < 99, 'server did not start: ' + serverLog);
}

const browser = await chromium.launch({ headless: true });
let passed = 0;
const pass = name => { passed += 1; console.log(`PASS: ${name}`); };
try {
  const dash = await (await browser.newContext()).newPage();
  const errors = [];
  dash.on('pageerror', error => errors.push(String(error)));
  const bodies = [];
  dash.on('request', request => {
    if (request.url().endsWith('/api/start') && request.method() === 'POST') bodies.push(JSON.parse(request.postData()));
  });
  await dash.goto(base + '/');
  await dash.waitForFunction(() => typeof startTask === 'function');
  const stored = () => dash.evaluate(() => sessionStorage.getItem('wcp.notes'));

  async function runTask(instruction) {
    const before = await dash.evaluate(() => currentState.result?.runToken ?? null);
    await dash.fill('#instruction', instruction);
    await dash.evaluate(() => startTask());
    await dash.waitForFunction(previous => currentState.phase === 'finished' && currentState.result &&
      currentState.result.runToken && currentState.result.runToken !== previous, before, { timeout: 60000 });
    await dash.waitForTimeout(300);
  }

  // 1. No notes yet: nothing is sent, and the answer says so.
  await runTask('What notes have I saved?');
  assert.equal(bodies.length, 1);
  assert.equal('savedNotes' in bodies[0], false, 'no saved notes: the key is not sent');
  assert.equal(await dash.textContent('#resultHeading'), 'Saved notes');
  assert.match(await dash.textContent('#answerText'), /No notes are saved/);
  pass('with no notes saved, nothing is sent and the answer says so');

  // 2. Notes in the tab (two of them planted: a secret and a script address).
  await dash.evaluate(() => sessionStorage.setItem('wcp.notes', JSON.stringify([
    { text: 'help@acme.test', url: 'http://127.0.0.1:1/a', title: 'Support' },
    { text: 'password: hunter2', url: '', title: '' },
    { text: 'Acme Studio', url: 'javascript:alert(1)', title: 'Home' }
  ])));
  await runTask('Show my saved notes.');
  assert.equal(bodies[1].savedNotes.length, 3, 'the notes in the tab are sent with the task');
  assert.equal(await dash.textContent('#resultHeading'), 'Saved notes');
  assert.equal(await dash.isVisible('#answerCard'), true);
  const answer = await dash.textContent('#answerText');
  assert.match(answer, /help@acme\.test/);
  assert.match(answer, /Acme Studio/);
  assert.ok(!/hunter2/.test(answer), 'a secret is not shown');
  const kept = JSON.parse(await stored());
  assert.deepEqual(kept, [
    { text: 'help@acme.test', url: 'http://127.0.0.1:1/a', title: 'Support' },
    { text: 'Acme Studio', url: '', title: 'Home' }
  ], 'what the tab keeps is what the server checked');
  pass('the notes are sent, shown, and kept as the server cleaned them');

  // 3. A refresh loses them, and the result still shown by the server does not bring them back.
  await dash.reload();
  await dash.waitForFunction(() => typeof startTask === 'function');
  await dash.waitForTimeout(1200);
  assert.equal(await stored(), null, 'a refresh clears the notes');
  await runTask('Show my saved notes.');
  assert.equal('savedNotes' in bodies.at(-1), false, 'after the refresh nothing is sent');
  assert.match(await dash.textContent('#answerText'), /No notes are saved/);
  pass('a refresh loses the notes and an old result does not bring them back');

  // 3b. Forgetting changes what the tab keeps: the notes left, as the server returned them.
  await dash.evaluate(() => sessionStorage.setItem('wcp.notes', JSON.stringify([
    { text: '$19 per month', url: 'http://127.0.0.1:1/pricing', title: 'Pricing - Acme' },
    { text: 'help@acme.test', url: 'http://127.0.0.1:1/a', title: 'Support' }
  ])));
  await runTask('Forget my saved notes about pricing.');
  assert.equal(await dash.textContent('#resultHeading'), 'Notes forgotten');
  assert.match(await dash.textContent('#answerText'), /Forgot 1 note:\n- \$19 per month/);
  assert.deepEqual(JSON.parse(await stored()), [{ text: 'help@acme.test', url: 'http://127.0.0.1:1/a', title: 'Support' }], 'the forgotten note is gone from the tab');
  await runTask('Forget my saved notes.');
  assert.deepEqual(JSON.parse(await stored()), [], 'and then all of them');
  await runTask('Show my saved notes.');
  assert.match(await dash.textContent('#answerText'), /No notes are saved/, 'a later request finds nothing');
  pass('forgetting removes notes from the tab, and later requests no longer find them');

  // 4. The History page clears them the same way history is cleared.
  await dash.evaluate(() => sessionStorage.setItem('wcp.notes', JSON.stringify([{ text: 'kept note', url: '', title: '' }])));
  await dash.goto(base + '/history');
  await dash.reload();
  await dash.waitForTimeout(500);
  assert.equal(await dash.evaluate(() => sessionStorage.getItem('wcp.notes')), null, 'refreshing the history page clears the notes too');
  pass('the history page clears the notes on a refresh');

  assert.deepEqual(errors, [], 'no page errors');
} finally {
  await browser.close(); stopServer();
}
console.log(`savednotes-dashboard: ${passed} groups passed`);
