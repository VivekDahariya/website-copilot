// "Upload <name>.pdf ...": a PDF the person names, taken from the private uploads
// folder, is attached to a file control and counted only when the browser holds
// that exact file. Request parsing, file checks and the whole run are covered.
// A scripted stand-in picks the planner's actions; the browser, the safety
// policy, the real approval provider and the completion check are real.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { executeNaturalLanguageTask } from '../src/agent/natural-language-executor.js';
import { createConversationalApprovalProvider } from '../src/agent/conversational-approval.js';
import { uploadRequest, resolveUploadFile } from '../src/agent/upload-file.js';
import { verifyDirectCompletion } from '../src/agent/direct-instruction.js';
process.env.COPILOT_HEADLESS = '1';
delete process.env.COPILOT_DIRECT_INSTRUCTION;

let groups = 0;
const ok = name => { groups += 1; console.log(`PASS: ${name}`); };
const pdf = label => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${label} ${'x'.repeat(120)}\ntrailer\n<< /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// 1. Which instructions ask for an upload, and of what.
{
  const table = [
    ['Upload assignment.pdf in the form and submit it.', { fileName: 'assignment.pdf' }],
    ['Upload "Math Assignment 3.pdf" to the drive folder', { fileName: 'Math Assignment 3.pdf' }],
    ['Please upload report.pdf, then click Send', { fileName: 'report.pdf' }],
    ['Upload notes.txt to the form', { unsupported: 'type' }],
    ['Upload photo.png', { unsupported: 'type' }],
    ['Upload run.exe', { unsupported: 'type' }],
    ['Upload ../../secret.pdf', { unsupported: 'path' }],
    ['Upload /etc/passwd.pdf', { unsupported: 'path' }],
    ['Upload C:\\Users\\me\\a.pdf', { unsupported: 'path' }],
    ['Upload my assignment pdf to Drive', { unsupported: 'unnamed' }],
    ['Upload a.pdf and b.pdf', { unsupported: 'several' }],
    ['Upload a.pdf and notes.docx', { unsupported: 'type' }],
    ['Go to drive.google.com and open the upload page', null],
    ['Do not upload report.pdf', null],
    ['Download report.pdf', null],
    ['Open the Pricing page', null]
  ];
  for (const [text, want] of table) {
    const got = uploadRequest(text);
    if (want === null) assert.equal(got, null, text);
    else if (want.fileName) assert.equal(got?.fileName, want.fileName, text);
    else assert.equal(got?.unsupported, want.unsupported, text);
  }
  ok('request parsing');
}

// 2. The named file is found only in the uploads folder, and only if it is a real PDF.
const root = await mkdtemp(join(tmpdir(), 'wcp-upload-test-'));
const uploads = join(root, 'uploads');
await mkdir(uploads);
const ASSIGNMENT = pdf('assignment');
await writeFile(join(uploads, 'assignment.pdf'), ASSIGNMENT);
await writeFile(join(uploads, 'fake.pdf'), Buffer.from('this is plain text, not a pdf '.repeat(10)));
await writeFile(join(uploads, 'tiny.pdf'), Buffer.from('%PDF-'));
await writeFile(join(root, 'outside.pdf'), pdf('outside'));
await symlink(join(root, 'outside.pdf'), join(uploads, 'linked.pdf'));
{
  const found = await resolveUploadFile('assignment.pdf', uploads);
  assert.equal(found.sha256, sha(ASSIGNMENT));
  assert.equal(found.bytes, ASSIGNMENT.length);
  for (const [name, dir] of [['missing.pdf', uploads], ['fake.pdf', uploads], ['tiny.pdf', uploads],
    ['linked.pdf', uploads], ['../outside.pdf', uploads], ['sub/a.pdf', uploads], ['.hidden.pdf', uploads],
    ['assignment.txt', uploads], ['assignment.pdf', null], ['assignment.pdf', join(root, 'nope')]]) {
    await assert.rejects(resolveUploadFile(name, dir), error => error.code === 'UPLOAD_FILE_UNAVAILABLE', `${name} is refused`);
  }
  ok('file checks');
}

// 3. The completion check wants the browser's own proof, not a click.
{
  const observation = { url: 'http://127.0.0.1/', title: 'Form', headings: ['Hand in'], visibleText: 'Hand in', actionableElements: [] };
  const entry = (verified, fileName = 'assignment.pdf') => ({ step: 1, decision: { ref: 'e1', operation: 'upload', value: '' },
    execution: { operation: 'upload', executionCompleted: true, verified, upload: { fileName, held: verified, shown: false } } });
  const check = history => verifyDirectCompletion({ instruction: 'Upload assignment.pdf', observation, history });
  assert.equal(check([]).completed, false, 'nothing attached');
  assert.equal(check([entry(false)]).completed, false, 'not read back from the browser');
  assert.equal(check([entry(true, 'other.pdf')]).completed, false, 'a different file');
  assert.equal(check([entry(true)]).completed, true, 'the browser holds the file');
  ok('completion check');
}

// A site that records what it receives.
const received = [];
const page = (body, title = 'Hand in') => `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
const pages = {
  '/form': page(`<form method="post" action="/receive" enctype="multipart/form-data"><label>Assignment file <input type="file" name="doc"></label><button type="submit">Submit</button></form>`),
  '/button': page(`<input id="f" type="file" style="display:none" onchange="document.getElementById('n').textContent=this.files[0].name"><button onclick="document.getElementById('f').click()">Choose file</button><p id="n"></p>`),
  '/plain': page(`<p>Nothing to attach here.</p><button>Next</button>`)
};
const server = http.createServer((request, response) => {
  if (request.method === 'POST') {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      received.push(Buffer.concat(chunks));
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(page('<p>Thank you, your file was received.</p>', 'Received'));
    });
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(pages[request.url.split('?')[0]] ?? page('<p>missing</p>', 'Missing'));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const realFetch = globalThis.fetch; const realLog = console.log;

async function run(start, instruction, script, { approve = true, uploadDirectory = uploads } = {}) {
  received.length = 0;
  let calls = 0; let approvalsAsked = 0; const prompts = [];
  globalThis.fetch = async (_url, request) => {
    prompts.push(String(request.body));
    // Only planner requests are scripted; the approval's plain-words wording
    // falls back to its explicit confirmation when the model is unavailable.
    let payload = null;
    try { payload = JSON.parse(JSON.parse(request.body).messages[1].content); } catch { /* not a planner request */ }
    if (!Array.isArray(payload?.availableElements)) return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
    const step = script[calls++];
    const reply = action => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(action) } }) });
    if (!step) return reply({ ref: '', operation: 'done', value: '' });
    const element = (payload.availableElements ?? []).find(item => step[0].test(String(item.label ?? '')));
    assert.ok(element, `the planner is shown ${step[0]}`);
    return reply({ ref: element.ref, operation: step[1], value: step[2] ?? '' });
  };
  const context = await browser.newContext();
  const tab = await context.newPage();
  if (start) await tab.goto(base + start);
  console.log = () => {};
  let result;
  try {
    result = await executeNaturalLanguageTask(tab, instruction, { orchestratorOptions: { agentOptions: {
      maxSteps: 6, uploadDirectory,
      approvalProvider: createConversationalApprovalProvider({
        requestUser: async () => { approvalsAsked += 1; return { optionId: approve ? 'approve' : 'deny' }; }
      })
    } } });
  } finally { console.log = realLog; }
  const url = tab.url();
  await context.close();
  return { result, approvalsAsked, calls, prompts, url, run: result.execution?.result ?? {} };
}

try {
  // 4. A visible file field and a Submit button: the site receives the exact bytes.
  {
    const r = await run('/form', 'Upload assignment.pdf in the form and submit it.',
      [[/Assignment file/, 'upload'], [/^Submit$/, 'click']]);
    assert.equal(r.result.status, 'verified_complete', r.result.reason ?? JSON.stringify(r.result).slice(0, 300));
    assert.equal(r.approvalsAsked >= 1, true, 'sending a file is approved first');
    assert.equal(received.length, 1, 'the site received one upload');
    assert.ok(received[0].includes(ASSIGNMENT), 'the site received the exact bytes');
    ok('form upload and submit');
  }

  // 5. A hidden field behind a "Choose file" button.
  {
    const r = await run('/button', 'Upload assignment.pdf using the Choose file button.', [[/Choose file/, 'upload']]);
    assert.equal(r.result.status, 'verified_complete', JSON.stringify({ reason: r.run.reason, history: r.run.history }).slice(0, 1500));
    const entry = (r.run.history ?? []).find(item => item.decision?.operation === 'upload');
    assert.equal(entry?.execution?.upload?.fileName, 'assignment.pdf');
    assert.equal(entry.execution.upload.sha256, sha(ASSIGNMENT));
    ok('button upload');
  }

  // 6. Approval denied: nothing is attached, nothing is received, no success is claimed.
  {
    const r = await run('/form', 'Upload assignment.pdf in the form and submit it.',
      [[/Assignment file/, 'upload'], [/^Submit$/, 'click']], { approve: false });
    assert.notEqual(r.result.status, 'verified_complete');
    assert.equal(received.length, 0, 'nothing reached the site');
    ok('denied approval sends nothing');
  }

  // 7. A page with nothing to attach to: no upload is offered, no success is claimed.
  {
    const r = await run('/plain', 'Upload assignment.pdf here.', [[/Next/, 'upload']]);
    assert.notEqual(r.result.status, 'verified_complete');
    assert.equal(received.length, 0);
    ok('no file control, no upload');
  }

  // 8. Early refusals: no website is opened and nothing is sent.
  {
    for (const [text, status] of [
      ['Upload notes.txt in the form', 'upload_refused'],
      ['Upload ../outside.pdf in the form', 'upload_refused'],
      ['Upload a.pdf and b.pdf in the form', 'upload_refused'],
      ['Upload my assignment pdf in the form', 'needs_clarification'],
      ['Upload missing.pdf in the form', 'upload_file_missing'],
      ['Upload fake.pdf in the form', 'upload_file_missing']]) {
      const r = await run('/form', text, []);
      assert.equal(r.result.status, status, text);
      assert.equal(r.result.executed, false, text);
      assert.equal(r.calls, 0, `${text}: the planner was not asked`);
      assert.equal(received.length, 0, text);
    }
    const none = await run('/form', 'Upload assignment.pdf in the form', [], { uploadDirectory: null });
    assert.equal(none.result.status, 'upload_file_missing');
    ok('early refusals');
  }

  // 9. The model's prompt never carries the file's path or contents.
  {
    const r = await run('/form', 'Upload assignment.pdf in the form and submit it.',
      [[/Assignment file/, 'upload'], [/^Submit$/, 'click']]);
    assert.ok(!r.prompts.some(body => body.includes(uploads)), 'the folder path is not sent to the model');
    assert.ok(!r.prompts.some(body => body.includes('%PDF-')), 'the file contents are not sent to the model');
    ok('prompt carries no path or contents');
  }
  console.log(`direct-instruction-upload: ${groups} groups passed`);
} finally {
  globalThis.fetch = realFetch; console.log = realLog;
  await browser.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
