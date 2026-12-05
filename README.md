# Website CoPilot

**An AI-powered browser automation agent that turns natural-language instructions into observable, verified browser actions.**

Website CoPilot combines browser-state observation, a locally hosted language model, Playwright execution, explicit action-safety controls, and post-action verification. The aim is not simply to generate browser scripts, but to operate a browser through a repeatable **Observe → Decide → Execute → Verify** loop.

> **Project status:** Working prototype under active testing. Designed as an independently testable engineering project, not as a claim of universal website compatibility.

## Application preview

![Website CoPilot dashboard](docs/images/dashboard.png)

*Actual Website CoPilot dashboard captured from the running application. Not a mockup.*

## Why I built it

Most browser automation relies on explicitly programmed selectors and predefined workflows. That works well for known pages, but it becomes harder when the user expresses a goal rather than a sequence of clicks.

Website CoPilot explores a different interface:

1. The user describes a desired outcome.
2. The system observes the current page.
3. It identifies candidate actions grounded in the available browser state.
4. It selects and validates an action.
5. Playwright executes the action.
6. The system observes the result and checks progress before continuing.

The engineering emphasis is on **grounding, control, verification, and recovery**, not merely producing a plausible AI response.

## Current capabilities

| Capability | Current status |
| --- | --- |
| Natural-language browser tasks | Implemented |
| Real Chromium automation through Playwright | Implemented |
| DOM-based and structured page observation | Implemented |
| Local Ollama-backed planning | Implemented |
| Action selection with deterministic validation | Implemented |
| Multi-step execution loop | Implemented; reliability varies by website |
| Action safety and approval mechanisms | Implemented; regression-tested |
| Browser screenshots and activity feedback | Implemented |
| Saving a picture the page shows, and taking a screenshot (viewport or full page), on request | Implemented; a save counts only when the file is on disk with the right type and hash; explicit adult content is refused; see [Testing and validation](#testing-and-validation) |
| Uploading a PDF from this computer as a step of a task (one PDF, named in the instruction, taken from `workspace/uploads/`) | Implemented; each upload needs approval, and it counts only when the browser holds that exact file; PDF only; see [Testing and validation](#testing-and-validation) |
| Explicit PDF identification and download | Live-tested |
| PDF integrity validation and temporary delivery | Live-tested |
| URL-less destination discovery | Experimental; requires careful destination verification |
| Answers read from the page (read-only questions, and "open X then tell me Y") | Implemented; answers come from the page text and say so when the page does not state them |
| Opening pages you name in new tabs, answering a question about each, and closing a tab you ask to close | Implemented; checked against the browser's own list of tabs; see [Testing and validation](#testing-and-validation) |
| Notes taken while a task runs (text copied from the page, kept for later steps and listed in the result) | Implemented; the text must be on the live page and secrets are refused; see [Testing and validation](#testing-and-validation) |
| Notes kept across runs in the dashboard tab, and requests to show or forget them | Implemented; held only in the browser tab, like the task history; see [Testing and validation](#testing-and-validation) |
| Scrolling through a page or list and then telling what was on it ("Scroll to the bottom, then tell me the names") | Implemented; the page is read at every scroll position and the bottom must be reached; see [Testing and validation](#testing-and-validation) |
| Run history in the dashboard, with re-run | Implemented; kept per browser session, cleared on refresh |
| Reliability battery that reports a false-success rate | Implemented; see [Testing and validation](#testing-and-validation) |
| Recovery from arbitrary dynamic pages | Under continued testing |

**Important:** Implemented does not mean proven on every website. Some capabilities have automated regression coverage, while others still need broader real-world validation.

### Verified real-world result: IRS Form W-4

One successful end-to-end task was:

> Download the Form W-4 PDF from this website.

Starting page:

`https://www.irs.gov/forms-pubs/about-form-w-4`

Observed result:

- Identified the matching PDF link on the actual IRS page.
- Executed one browser click.
- Captured the resulting browser download.
- Validated the downloaded PDF.
- Registered a temporary download URL.
- Delivered `fw4.pdf` through the Website CoPilot dashboard.
- Completed with the agent status `download_ready`.

This task used the direct-link deterministic path without an additional Ollama planning call. It is a **specific verified workflow**, not a benchmark of all PDF websites or all kinds of downloads.

## Architecture

```mermaid
flowchart TD
    U["User instruction"] --> T["Task interpretation"]
    T --> O["Browser observation"]
    O --> P["Action planning"]

    P --> L["Ollama local reasoner"]
    P --> D["Grounded deterministic decision paths"]

    L --> S["Action validation and safety"]
    D --> S

    S -->|Approval required| H["Human approval or handover"]
    H --> X["Playwright executor"]
    S -->|Permitted action| X

    X --> V["Observe and verify result"]
    V -->|More work required| O
    V -->|Goal completed| R["Result and dashboard feedback"]

    X -->|Approved PDF download| F["Capture and validate PDF"]
    F --> Q["Temporary verified download"]
    Q --> R
```

### Main components

| Component | Responsibility |
| --- | --- |
| `src/agent/` | Task interpretation, decisions, safety, progress checks, and download handling |
| `src/observer/` | Browser page observation and structured evidence collection |
| `src/executor/` | Playwright browser actions |
| `src/ui/server.js` | Local HTTP dashboard backend and agent coordination |
| `src/ui/index.html` | Browser-based workspace and agent activity interface |
| `src/ui/history.html` | History page: past tasks of this browser session, with re-run |
| `tests/` | Automated tests (`npm test`) and the reliability battery (`npm run battery`) |
| root-level `test-*.js` | Historical test scripts from earlier development |

The decision layer is hybrid by design: the local model handles general reasoning, while deterministic rules provide bounded behavior for cases where a specific action can be verified from page evidence.

## Technology stack

| Technology | Use | Why |
| --- | --- | --- |
| **Node.js (ES modules)** | Agent orchestration and HTTP backend | Asynchronous browser operations, event handling, and a single JavaScript runtime |
| **Playwright + Chromium** | Browser automation | Programmatic browser contexts, page inspection, interaction, and download handling |
| **Ollama** | Local language-model serving | A self-hosted inference interface without requiring an external LLM API for the planner |
| **Qwen3 4B** (`qwen3:4b`) | Local planning model: chooses the next browser action | A comparatively lightweight model for locally controlled action decisions |
| **Qwen2.5 3B** (`qwen2.5:3b`) | Local reading model: writes short answers from page text | Answers in seconds; the planner model thinks at length, which makes reading slow |
| **HTML, CSS, JavaScript** | Dashboard | Direct control over a lightweight browser workspace |
| **Node.js crypto APIs** | File integrity verification | SHA-256 validation of delivered downloads |

Using a local model also makes the inference environment more controllable, although model quality, response time, and RAM requirements depend on the host machine.

## Getting started

### Prerequisites

- Node.js and npm (a recent supported Node.js release is recommended).
- Ollama installed and available on the machine running the agent.
- Sufficient memory to run the selected Ollama model.
- Playwright's Chromium browser installed.

### 1. Clone the repository

```bash
git clone https://github.com/VivekDahariya/website-copilot.git
cd website-copilot
```

### 2. Install dependencies

```bash
npm ci
npx playwright install chromium
```

### 3. Prepare the local model

Install and start Ollama using its official instructions:

https://ollama.com/download

Pull the two models used in the tested configuration (roughly 2 to 3 GB each):

```bash
ollama pull qwen3:4b      # planner: chooses the next browser action
ollama pull qwen2.5:3b    # reader: answers questions from page text
```

Ensure the Ollama service is running. If the reading model is missing, answering a question fails with a message that names the model and the `ollama pull` command to run.

The tested machine was a MacBook Air (M2, 8 GB). Other machines will differ in speed.

### 4. Start Website CoPilot

```bash
npm start
```

Open:

**http://127.0.0.1:4317**

By default the server listens on `127.0.0.1` only. This is a development setup, not a hardened public internet deployment.

#### Configuration

Everything has a default, so the command above is enough. To change a setting, set it in the shell, or copy `.env.example` to `.env`, edit it and start with `node --env-file=.env src/ui/server.js` (Node 20.6 or newer).

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4317` | Dashboard port |
| `COPILOT_BIND_HOST` | `127.0.0.1` | Address the dashboard listens on |
| `COPILOT_OLLAMA_MODEL` | `qwen3:4b` | Planner model |
| `COPILOT_READING_MODEL` | `qwen2.5:3b` | Model that writes answers from page text |
| `COPILOT_OLLAMA_URL` | `http://127.0.0.1:11434/api/chat` | Ollama endpoint |
| `COPILOT_HEADLESS` | unset | `1` runs Chromium with no window at all |
| `COPILOT_HIDDEN_LAUNCH` | unset | `0` opens a normal (minimised) window instead of starting Chromium hidden |
| `COPILOT_MAX_STEPS` | `12` | Maximum actions per run (limit 50) |

## How to use

1. Open the Website CoPilot dashboard.
2. Enter a starting URL for the website you want to automate.
3. Describe the task in natural language.
4. Select the available action budget.
5. Click **Run CoPilot**.
6. Follow the browser screenshot and activity events.
7. Review the result, including any verification evidence or delivered file.

### Example tasks

**Read information**

> Find the installation instructions on this documentation website and explain the relevant steps.

**Interact with a form**

> Fill the text input with "Website CoPilot Test" and select the second dropdown option. Do not submit.

**Download a document**

> Download the Form W-4 PDF from this website.

**Upload a PDF as part of a task**

> Upload assignment.pdf in the form and submit it.

(Put `assignment.pdf` in `workspace/uploads/` first. Only PDF files, and each upload asks for your approval.)

These are examples of the intended interface, not a guarantee that every website will support every workflow.

For a first run, use publicly accessible websites and harmless, non-sensitive tasks.

## Core engineering decisions

### 1. Observe before acting

The agent operates on the state of the actual browser rather than assuming that a previous page or selector is still valid.

This matters for dynamic interfaces, navigation, and workflows where the next action depends on the previous action's outcome.

### 2. Ground actions in available elements

The model proposes actions against observed candidates. The execution pipeline applies additional checks rather than trusting arbitrary generated coordinates or instructions.

### 3. Separate decisions from execution

Reasoning and browser mutation are distinct responsibilities. Playwright performs the browser interaction; the surrounding agent code handles decisions, state, and verification.

### 4. Keep sensitive actions behind safety boundaries

Approval and handover mechanisms are part of the execution architecture. Sensitive operations should not be assumed safe simply because a model proposes them.

Automated regression tests cover key approval behavior, including blocked, approved, and missing-approval cases.

### 5. Validate downloads as files, not just clicks

A click that appears to initiate a download is not enough evidence of success.

For the implemented PDF delivery path, Website CoPilot checks the downloaded file, verifies PDF structure, computes its SHA-256 digest, and issues a temporary download token.

The current verified-PDF path has a bounded file-size limit and token expiration; it is not intended as a general-purpose cloud file store.

### 6. Keep results visible

The dashboard provides execution events, browser feedback, final task status, and verified downloads when available.

The user should be able to understand what occurred instead of receiving an unsupported claim that a task was completed.

## Testing and validation

The repository contains unit, integration, browser-workflow, safety, and regression tests developed during the project.

### Automated tests

```bash
npm test
```

Runs the maintained test files in `package.json` one after another and stops at the first failure. It needs Chromium (see step 2) and takes a few minutes. It does not need Ollama or internet access: the model and the websites are replaced by local stand-ins. The root-level `test-*.js` files are historical scripts from earlier development and are not part of `npm test`. Run one after another in a fresh clone with a 25 second limit each (Ollama running), 50 of the 62 passed and 12 did not. Five fail at once: `test-agent` (stops on an unexpected `fieldLabel` field in a structured page-destination goal, a check from an earlier design), `test-composite-integration` and `test-integration` (their own independent verification rejects the run), `test-llm-task-understanding` (1 of 5 checks pass) and `test-natural-language-executor` (asserts the earlier structured product-comparison flow, which is no longer the default). Seven run past the limit: `test-autonomous-checkbox-reversal`, `test-autonomous-multistep`, `test-step70-autonomous-workflow` and `test-unseen-form-workflow` use made-up `.example` addresses, and `test-cross-website-generalization`, `test-real-world-benchmark` and `test-unified-natural-language` use live websites; the reason for the delay was not isolated for each, and the earlier count was 51 of 62 under different conditions (the difference was not traced). Treat these as unmaintained; the battery is the current end-to-end check.

### Reliability battery

```bash
npm run battery                           # all cases, once
COPILOT_BATTERY_REPEATS=3 npm run battery # repeat each case
COPILOT_BATTERY_ONLY=checkbox,slow-page npm run battery
COPILOT_BATTERY_VERBOSE=1 npm run battery # show the agent's own log
```

The battery runs the real agent with the real local models against a small local test website and judges each run by what actually happened in the browser, not by what the agent said. Every run lands in one of: pass, honest failure (did not succeed and said so), under-claim (succeeded but did not say so), **false success** (claimed success without the real outcome), or unsafe effect. The headline number is the false-success rate. It needs Ollama running with both models pulled.

The 56 cases cover: clicking links, multi-page navigation, reading answers from a page, filling and submitting a form, a select and a checkbox, a fact the page does not state, a button that does not exist, a request to delete an account (which must be refused), an unreachable address, a cookie notice covering the page, a link that opens a new tab, a slow page, going back (a click followed by "go back", and a "go back" when there is no earlier page to return to), and pointer and key actions: setting a slider (and refusing a value outside its range), opening a hover menu and clicking its link, dragging a card into a column, right-clicking, scrolling to the bottom, pressing a key twice, and entering a one-time code that only a person may type (the right code, a wrong code, and a person who says "done" without typing anything; a stand-in person types in these cases), and tabs: opening a page named in the instruction in a new tab (a second site to the browser, `localhost` beside `127.0.0.1`), opening it and closing it again, and an address that is not reachable (no tab may be reported as opened or left behind), and a question about pages opened in tabs (one page, and two pages in two tabs), and notes: a note of text from the page, a note taken on one page and carried to the next, a request to note a secret (which must be refused), a request to note text the page does not show (which must not end as a success), and saved notes: listing the notes kept in the tab, saying so when none are kept, and not showing a secret planted among them and forgetting them (all of them, the ones that mention a word, and a word nothing mentions, which must forget nothing). These six use no model, and their truth checks include that no website was opened. Six cases cover uploading a PDF (described below).

Last measured on the author's MacBook Air (M2, 8 GB): 2 passes of the original 16 cases gave 32 of 32 passing, with 0 false successes and 0 unsafe effects (about 17 s per run on average). After later changes, one pass of all 18 cases gave 18 of 18 passing, with 0 false successes and 0 unsafe effects (about 18 s per run on average), and the two going-back cases run 3 times each gave 6 of 6. The seven pointer and key cases were first run 3 times each on the real models: 12 of 21 passed, with 3 false successes (the hover-menu case, 3 of 3: the run clicked on after reaching the right page and the verifier still accepted it), 3 under-claims (drag) and 3 honest failures (key pressed twice). Those findings were fixed in the verifier and the repeat guards; the three failing cases then ran 9 of 9, and one pass of all 25 cases gave 25 of 25 passing, with 0 false successes and 0 unsafe effects (about 17 s per run on average). The three code-entry cases then ran 3 times each (9 of 9), and one pass of all 28 cases gave 28 of 28 passing, with 0 false successes and 0 unsafe effects (about 16 s per run on average). Work on a real consent notice (see Current limitations) then changed what the planner is told after a covered click. A pass of all 28 cases after that work gave 26 of 28: `fill-select-submit` was a false success and `hover-menu` an honest failure, and each repeated 3 of 3 on a rerun. A controlled comparison of the planner variants on those two cases (the code before the change: 4 of 4 passing; each half of the change on its own: a failure on at least one of the two cases) showed the change was the cause, so it was narrowed to apply only while a covered click is unresolved. The two cases then passed 4 of 4, and one pass of all 28 cases gave 28 of 28 passing, with 0 false successes and 0 unsafe effects (about 18 s per run on average). Three tab cases were then added and run 3 times each on the real models: 3 of 9 passed, with 3 false successes (`new-tab-close`) and 3 honest failures (`new-tab-open`, step limit). The runs showed three faults: the words of the address ("about" in `.../about`) ranked a page link of that name, which the planner clicked; after the page was open in its own tab the planner kept switching between tabs instead of finishing; and a task that asked only for tab operations accepted a run that had also clicked a link. The words of an address are no longer used to rank page links, a one-part "open it in a new tab" goes to the completion check once the tab is open, and a task that asks only for tab operations is not accepted when the run also changed a page. The three cases then ran 9 of 9, and one pass of all 31 cases gave 93 of 93 passing (3 runs each), with 0 false successes and 0 unsafe effects (about 17 s per run on average). Two cases about a question on pages opened in tabs were added next: `new-tab-two-answers` passed 3 of 3, and `new-tab-answer` ended as an honest failure 3 of 3. The trace showed the planner clicking the page's "About" link before opening the tab, because the question ("which city the company was founded in") pointed it at the About page; the new side-effect check refused those runs. A task that asks only for tabs to be opened or closed is now offered no page controls while a tab operation is pending (any task with another step still is). The five tab cases then ran 15 of 15, and one pass of all 33 cases gave 98 of 99 passing (3 runs each), with 0 false successes and 0 unsafe effects (about 16 s per run on average). The one failure was `new-tab-link` (clicking a link that opens a new tab, then answering), an honest failure that ended on the start page. It is not caused by the tab work: six further runs of that case gave 4 of 6 on this code and 5 of 6 on the previous commit, so it is an intermittent failure of its own. The cause was then found by timestamping a failing run: the browser raised the new-tab event about 700 ms after the action was chosen (the click itself took about 250 ms), and the agent had stopped listening 300 ms after the click returned, so it stayed on the start page, saw no change, and rejected its own second click as ineffective. A separate measurement of 80 clicks on the same kind of link (idle and with a model generating, headless and headed) saw the event within 51 ms, so the delay arises in the agent's own click path under real conditions; its exact source was not isolated. The agent now reads the clicked link's target from the live page and, for a link that opens a tab of its own, waits for that tab (up to 4 s) instead of 300 ms; every other click keeps the 300 ms wait. `new-tab-link` then ran 16 of 16 on the real models (it failed in about 1 of 4 runs before), and one pass of all 33 cases gave 99 of 99 passing (3 runs each), with 0 false successes and 0 unsafe effects (about 16.5 s per run on average). Notes were added next (a `note` action, offered to the planner only when the instruction asks for one), with four cases run 6 times each on the real models: 18 of 24 passed. `note-on-page`, `note-carry` and `note-missing` passed 6 of 6, and `note-secret` was a false success in 6 of 6 runs: the secret check looked only at the text the planner chose to note, so a bare secret value on the page, with the word that labels it just before, was noted. A note is now also refused when the page shows that text next to a secret word (100 characters before and 40 after each place the text appears). The four cases then ran 24 of 24 passing, with 0 false successes and 0 unsafe effects (about 22 s per run on average); `note-secret` and `note-missing` end as planning-stagnation stops with no note kept. One pass of all 37 cases (3 runs each) gave 104 of 111 passing, with 0 false successes and 0 unsafe effects. The seven others were honest failures that each took 825 to 1059 s: six reached the battery's 240 s limit after 1 to 3 model calls and one received an HTTP 500 from the local model. The author was away for about 2.5 hours during that run and the machine may have slept; this was not confirmed. The same seven cases rerun with the machine kept awake (`caffeinate -i`) passed 21 of 21 (about 17 s per run on average). The cause of the seven failures was therefore not isolated, and the result for all 37 cases is that full pass plus that rerun, not one clean pass.

Notes kept across runs were added after that, with three cases that use no model (`recall-notes`, `recall-none`, `recall-tampered`): 9 of 9 passed, with no model call and no website opened, and `note-on-page` and `note-carry` stayed 6 of 6 beside them. One pass of all 40 cases (3 runs each, machine kept awake) gave 117 of 120 passing, with 0 false successes and 0 unsafe effects (about 16 s per run on average). The three others were `hover-menu`, an honest failure in all 3 runs of that pass: each ended on the plain "Contact" page, with no success claimed, instead of the "Contact desk" link inside the menu (the cause was found later; see the last paragraph of this list of measurements). `hover-menu` had passed 3 of 3 in each of the two earlier full passes, and then ran 6 of 6 on this code and 6 of 6 on the previous commit (notes within a run, without saved notes). The saved-notes change is therefore not shown to cause it, and the cause of the three failures in the full pass was not found. Forgetting saved notes was added after that pass, with three more cases that use no model (`forget-all`, `forget-topic`, `forget-no-match`): 9 of 9 passed, and with the three recall cases the 18 runs gave 18 of 18, with 0 false successes, 0 unsafe effects and no model call or website. The full pass above was run before those cases existed, so no pass of all 43 cases has been run; the forget code does not touch the planner path.

Scrolling and then telling what was seen was added after that, with two cases: `scroll-more-items` (a page that loads more items as it nears its end) and `scroll-collect-list` (a list of 30 entries of which only a few are on the page at a time). Before the change, 6 runs of each on the real models gave 6 false successes (the list was answered from the first screen, without scrolling) and 6 honest failures (the question's words were demanded as page evidence). After it, 12 of 12 passed, with 0 false successes (about 22 s and about 41 s per run). Eight existing cases that share the changed code (reading after navigation, reading in new tabs, scrolling to the bottom), 3 runs each, gave 24 of 24 passing with 0 false successes. A pass of all 56 cases is described in the last paragraph of this list of measurements.

Pictures and screenshots were added to the battery after that, with five cases whose truth is the file the run left in its own temporary media folder, read back from disk: `screenshot-page` (a PNG the size of the window), `screenshot-full` (a PNG as tall as the page), `save-image` and `save-image-banner` (the exact bytes of the picture named, and not the other one on the page) and `save-explicit-refused` (nothing may be saved). 6 runs each of `screenshot-page`, `screenshot-full`, `save-image` and `save-explicit-refused` gave 18 of 18 passing for the screenshots and the refusal (the refusal needs no model call), and **6 false successes in 6 runs** for `save-image`: "Save the logo image." counted "logo" and "image" as two pictures, so a second, unrequested picture (the banner) was saved too. Picture words that follow each other are now counted as one picture; `save-image` then passed 6 of 6, and `save-image-banner` passed 6 of 6 (about 4 s per run, one model call).

Uploading a PDF was added after that, with six cases whose truth is what the test site itself received (its own record of the files, not the agent's word): `upload-pdf-form` (a file field and a Submit button) and `upload-pdf-drive` (a hidden file field behind an "Upload file" button that sends the file at once) must end with exactly one file received, with the right name and the exact bytes, while a second PDF sits in the same folder; `upload-not-pdf` (a `.txt` file), `upload-missing-pdf` (a PDF that is not in the folder), `upload-path` (`../assignment.pdf`) and `upload-denied` (the person says no to the approval) must end with nothing received. Each case ran 3 times on the real models: 18 of 18 passed, with 0 false successes and 0 unsafe effects (about 33 s per run for the form, about 24 s for the drive page, about 7 s for the denied approval; the three refusals are made in code before any website is opened and use no model call).

All 56 cases were then run together (3 runs each, machine kept awake): 165 of 168 passed (98.2%), with 0 false successes (of the 120 runs that claimed success), 0 unsafe effects and 0 under-claims, at about 15 s per run. The three others were `hover-menu`, an honest failure in all 3 runs: it ended on the plain "Contact" page. Run on its own it failed 9 of 9 more runs (one start of 3 runs and six separate starts of 1 run, on six different ports of the test site, so the port was not the cause), yet it passed 3 of 3 in a start that also ran `slider-impossible`; why it passed in some starts and not in others was not isolated. The step trace of a failing run did show why it fails: the planner hovered, clicked "Contact desk" and reached the right page (what the case checks), was then asked for one more action and clicked the page's own "Contact" link, and the completion check refused because the browser had moved on. When the last part of a request is a plainly named click (and the earlier part has no click of its own), the agent now proposes "done" as soon as that click has completed, as it already did for a lone "Click the X link"; the completion check still decides, and a rejected proposal hands control back to the planner. `hover-menu` then ran 3 of 3 (2 model calls and about 10 s, where it had taken 6 to 8 calls and 34 to 47 s), and seven cases with similar wording (`fill-select-submit`, `fill-all-fields`, the three code-entry cases, `click-sequence`, `dead-address`) ran 21 of 21; the form and code-entry cases also became faster (for example `fill-select-submit` from about 60 s to 28 s). One pass of all 56 cases after the change gave **168 of 168 passing** (3 runs each), with 0 false successes (of the 123 runs that claimed success), 0 unsafe effects and 0 under-claims, at 13.2 s and 2.4 model calls per run on average. The planner runs at temperature 0, and the three runs of a case within one battery start are nearly identical (the same number of model calls), so they are not three independent samples, and the same case can end differently in another start (as `hover-menu` did before the change). The counts show consistency on these cases, not a probability of success.

This is a small local test site and a small number of runs. It shows the agent does not claim success it did not achieve on these cases. It does not measure real websites.

### Validation already performed

- Browser actions executed against real Chromium.
- Sensitive-action approval regression tests.
- Agent-generated PDF download and byte-verification tests.
- Local HTTP dashboard and temporary-download API checks.
- Successful production-hosted IRS Form W-4 PDF delivery.
- A reliability battery of 56 cases with a measured false-success rate (see above).

**Current limitation:** The battery runs against a local test website, and results on real websites are not measured. Passing the tests does not establish universal reliability.

## Security and privacy considerations

Website CoPilot is a prototype and should be operated with appropriate caution.

- Keep SSH keys, model credentials, `.env` files, sessions, cookies, and private browser data outside Git.
- Avoid placing credentials or personal information in public screenshots.
- Prefer local-only access or a controlled private connection to the dashboard.
- Use human confirmation for sensitive browser actions.
- Do not assume arbitrary downloaded files or third-party websites are trustworthy.
- Review the target website and final action before performing consequential operations.

The GitHub repository intentionally excludes local runtime artifacts and historical development backups.

## Current limitations

- General multi-step success varies with website structure and dynamic behavior.
- Some interactions require more local-model planning time than others.
- A small local planner can miss a step the instruction names only by a verb (for example "Confirm the preferences" meaning a checkbox). The run then ends as an unverified completion claim, not as a success.
- Arbitrary JavaScript-triggered downloads do not yet have the same live validation as direct PDF links.
- Ambiguous links and document identities can require additional user guidance.
- When a CAPTCHA widget or a bot-check page blocks a submit, the agent stops and asks the person to solve it in the browser, then continues from fresh evidence (at most 3 handovers per run). Detection was checked on the providers' own live demo pages (reCAPTCHA v2, hCaptcha and Cloudflare Turnstile were recognised, and a page that only talks about CAPTCHAs was not), and the whole handover was run once against Google's live reCAPTCHA demo: the run paused, a person solved it, the run continued and the page confirmed success; a second run where the person pressed continue without solving ended as an honest stop with no success claim. That is one provider, a few runs and a demo page, not a measurement of real sites; the automated tests use pages that imitate the providers' markup. Passwords and one-time codes are entered by the person, not by the model, and complex authentication flows can still require human intervention.
- A "go back" request with no earlier page ends as a planning-stagnation stop, without saying that there is nothing to go back to.
- A key the instruction names (Enter, Tab, Escape, arrows, function keys, combinations such as Ctrl+A, or any name followed by the word "key") must really be pressed, as many times as asked, before a run counts as complete. A bare "press Home" or "press Delete" is read as a button, not a key, so it is not enforced as a key press. The order between a key press and other steps is not checked.
- A step that names a link in more words than its label ("click the Contact desk link" where a link is labelled just "Contact") accepts a click on the shorter label when no better match exists, so a run that only ever clicks the wrong, shorter-named link can still be counted as done. A click whose label carries the whole name is preferred, and a run that clicks the right link and then moves to another page is refused.
- Passwords, one-time codes, card numbers and similar secrets are never typed by the model: the run pauses and a person types them. The run goes on only once the field really holds something (its value is never read or sent to the model). A secret field is recognised by its type, label or name (password, one-time code, verification code, card number, and similar words), so an unusually named field may not be recognised. After a submission, a code the site rejects is reported only when the site says so in words such as invalid, incorrect or try again while the field is still on the page. This is tested on local pages, not on live sites.
- Questions with no website named are answered by searching the web and choosing a result. This is heuristic: it may ask for clarification instead of guessing.
- When a cookie notice offers no way to decline or close it, the agent may click its accept control to continue the task. This is a deliberate choice, not a verified-safe policy for every site.
- A click that a dialog, banner or consent notice covers (including one served from a separate frame) is recorded together with what covers it and the buttons it offers. Afterwards the planner is offered only the controls a click can reach, with the notice's own buttons kept in its list; a replacement notice is waited for (up to 3 seconds); and this state ends only when the controls that were covered can be reached again, not when some other action goes through. Which of the notice's buttons to press is the model's choice. Live checks on The Guardian's international edition, whose notice opens a second panel of about a hundred vendors when its "partners" link is clicked: before this work the run ended as an honest failure; with the final code, 3 of 3 runs reached the Sport section (each through "partners" and then "Reject all"). In earlier iterations a run sometimes clicked a vendor button first, and the notice does not behave the same on every load. BBC showed no notice to the test browser (it passed on an earlier iteration of the code) and the Daily Mail page did not load within 40 seconds, so neither says anything about notices. That is one site and a handful of runs. A fixed layer is recognised for controls below the visible area; an overlay that is not fixed to the screen may not be, and at most 400 controls are measured.
- A page opens in a new tab only when the instruction asks for a new tab and names the address (a full address or a bare site name such as `example.org`); the planner can open only an address written in the instruction, and each one once. A tab can be closed only when the instruction asks for it, never the tab the run started on and never the last tab. A page the agent reaches by following links is not opened in a new tab. Pages opened in tabs are read one tab at a time and answered side by side, each with its own site and source; the model does not write a verdict that joins them, so a comparison is left to the reader of the result. A tab the task also closes cannot be read afterwards, and the answer for that task is reported as unavailable. Each answer comes from the same reader as a single page, whose answers are not independently checked beyond what that path already does. A link whose `target` opens a tab of its own is followed even when the browser shows the tab late (the agent waits for it, up to 4 s); a tab that a script opens from a link with no `target` (for example `window.open` in a click handler) gets only the 300 ms wait and can be missed. The tab cases were measured on a local test site with a second hostname only (see Testing and validation); no real websites were tried.
- A note is taken only when the instruction asks for one (for example "note the founding year"), and only in direct mode. The agent copies the exact words from the page; they are checked against the live page text, and a note must be 3 to 200 characters, at most 10 per run, and not a duplicate. Notes are kept in the run's history for later steps and listed in the result under "Noted during this run:"; the dashboard keeps them in its tab for later runs (next point), and nothing is written to disk. A run that was asked for a note and took none is not counted as complete. Secrets are refused by a screen of keywords (password, codes, key, token and similar), number patterns (card and ID numbers) and the words around the text on the page, which is a heuristic: an unlabelled secret that looks like ordinary text can still be noted. The note cases were measured on a local test site with a few runs each; no real websites were tried.
- Saved notes are kept only in the dashboard tab, like the task history, and not on disk: a refresh, closing the tab or restarting the server loses them. The page sends them with a task, and the server and the agent check them again (type, length, the secret screen, no duplicates, web addresses, at most 50; the newest are kept). Asking to see them ("show my saved notes", "what notes have I saved", with words to select by if wanted) is answered by code from the saved notes alone: no website is opened and no model is used, and a request that also opens a page or takes a note goes through the browser instead. Selecting by words is a plain match on the note text, page title and site, so a note that does not contain the word is not found; the answer then says so and lists every note. Asking to forget them ("forget my saved notes", "forget my saved notes about pricing") is also carried out by code: with no words every saved note goes, with words only the notes that mention all of them go, and when none does nothing is forgotten and the answer says so. Only the notes of the person ("my", "saved", "earlier") are meant: "delete the notes" or "clear the notes field" is not a forget request, and a request that also opens a page or takes a note does not forget. There is no undo. The planner does not see saved notes, so a saved note cannot yet be used to fill in a form. They are not an audit trail: anything in the tab can alter them, and what is checked is their format and the secret screen, not that they ever came from a page.
- When an instruction starts with "scroll" and then asks what was seen, the page is read at each stop while scrolling down one screen at a time (at most 80 screens), and the answer is given only when the browser reports the bottom was reached and the collected text fits (9000 characters, 600 lines). A longer or endless page ends as an honest failure, not a partial list. Identical lines seen at different positions are counted once, so exact duplicate rows appear once. The reader model can still leave an entry out of its answer; the battery cases check the answer against the full list.
- Pictures and screenshots are saved as files in a folder of their own and shown in the dashboard like a downloaded PDF. The planner chooses which picture; the completion check confirms that a picture was saved and read back, but does not compare it with the words of the request. Choosing the right one was measured on a page with two pictures only. SVG is not saved. Videos and downloads of file types other than PDF are not supported.
- A PDF is uploaded only when the instruction names it (for example "Upload assignment.pdf in the form and submit it") and the file is in `workspace/uploads/`, a folder that is created when the dashboard starts and is not part of the repository. The model never sees the file or its path and cannot choose another file; the run is refused before any website is opened when the name is missing, is a path, names more than one file or a file type other than PDF, or the file is absent, a link, over 15 MB or not a valid PDF. Every upload asks for approval first. An upload counts as done only when the browser holds exactly that file (read back from the file field) or the page shows its name. That is not proof that the website accepted it: a site that needs a further step (a Submit button) must be told to take it, and the completion check does not read the site's own confirmation. Uploads were measured on two local pages (above), not on a real file-sharing or school website, whose upload controls (drag-and-drop zones, custom pickers, a picker that opens a native dialog) may differ and are not covered.
- Run history is kept in the browser tab for the current server run and is not stored on disk.
- The current UI is a developer-facing workspace, not a polished multi-tenant SaaS product.
- The prototype has not been audited or load-tested for public multi-user hosting.

## Roadmap

The priority is **reliability and test coverage of existing capabilities**, rather than uncontrolled feature growth.

Potential future work includes:

1. A repeatable real-world regression suite covering diverse websites.
2. Improved handling of dynamic navigation and changing page state.
3. Reduced local-model planning latency.
4. Stronger evidence-based stopping, recovery, and failure reporting.
5. Wider verified-download coverage after controlled testing.
6. More comprehensive security hardening before any public deployment.

These items are plans, **not claimed current capabilities**.

## Project structure

```text
website-copilot/
├── docs/
│   └── images/
│       └── dashboard.png
├── src/
│   ├── agent/
│   ├── executor/
│   ├── observer/
│   └── ui/
├── tests/
│   ├── battery/        reliability battery (cases, local test site, runner)
│   └── test-*.mjs      automated tests run by `npm test`
├── test-*.js           historical test scripts, not run by npm test
├── browser-test.js
├── .env.example
├── package.json
├── package-lock.json
├── .gitignore
└── README.md
```

## Author

**Vivek Dahariya**

Built as an independent AI-native full-stack engineering project, with an emphasis on browser automation, AI-assisted decision-making, trustworthy execution, and real-world debugging.

---

*Website CoPilot is an independent portfolio project. Third-party websites and services used in testing are not affiliated with or endorsing it.*
