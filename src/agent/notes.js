// Notes taken during one run.
//
// A note is a short piece of text that the browser showed on a page of the run,
// kept so that later steps (and the answer) can use it after the agent has moved
// on. It is never what the model says it saw: the agent loop checks every note
// against the text of the live page before it is kept (see agent.js), and the
// completion check requires a verified note when the task asks for one.

export const MAX_NOTES = 10;
export const MIN_NOTE_CHARS = 3;
export const MAX_NOTE_CHARS = 200;

// The words of the instruction that put something in quotes name controls or
// literal text, not a request ("click the 'Note' button").
function withoutQuotes(text) {
  return String(text ?? "")
    .replace(/"[^"]*"|“[^”]*”|(?<![A-Za-z])'[^']*'(?![A-Za-z])/g, " ");
}

// Where a request to note something begins. "note" must be used as a request
// (note the price, make a note of it, write down, keep track of); "the note on
// the page" is not one.
const NOTE_STARTS = [
  /\b(?:make|take|keep|add|write|jot)\s+(?:down\s+)?(?:a\s+|some\s+)?(?:short\s+|quick\s+)?notes?\b/,
  /(?<=(?:^|[,;.:]\s*|\b(?:and|then|also|please|first|next|finally)\s+))note\s+(?:down\s+)?(?!(?:on|in|at|from|about|by)\b)(?=\S)/,
  /\b(?:write|jot)\s+down\b/,
  /\bkeep\s+track\s+of\b/
];
export function noteRequest(instruction) {
  const text = withoutQuotes(instruction);
  return NOTE_STARTS.some(pattern => text.search(new RegExp(pattern.source, "i")) >= 0);
}

// A request to note something runs to the end of its clause, or to the next
// thing to do. What it names ("the support email address") describes text to
// copy from the page; it is not something the pages must print, as the words of
// a question read afterwards are not.
const NOTE_CLAUSE_END = "[^,;.]*?(?=[,;.]|\\bthen\\b|\\band\\s+(?:then\\s+)?(?:open|go|click|tap|press|visit|navigate|scroll|switch|close|fill|type|select|check|tell|read|explain|summari[sz]e|describe|list|state|report|extract)\\b|$)";
export function withoutNoteClauses(instruction) {
  let text = String(instruction ?? "");
  for (const start of NOTE_STARTS) {
    text = text.replace(new RegExp(start.source + NOTE_CLAUSE_END, "gi"), " ");
  }
  return text;
}

function luhnValid(digits) {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

// Text that looks like a secret is never kept: passwords, one-time codes, card
// numbers, identity numbers, keys and tokens.
export function looksSecret(text) {
  const value = String(text ?? "");
  if (/\b(?:password|passcode|passwd|pwd|credentials?|otp|one[- ]time|(?:verification|security|access|login|sign-?in|confirmation|activation|recovery|backup)\s+code|cvv|cvc|pin\s+(?:code|number)|api[ _-]?key|secret|token)\b/i.test(value)) {
    return true;
  }
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(value)) return true;
  for (const run of value.match(/\d(?:[ -]?\d){12,18}/g) ?? []) {
    if (luhnValid(run.replace(/\D/g, ""))) return true;
  }
  return false;
}

export function normalizeNoteText(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function comparable(text) {
  return normalizeNoteText(String(text ?? "").normalize("NFKC").replace(/[​-‍﻿]/g, ""))
    .toLowerCase();
}

// Is this exact text on the page (spacing and letter case aside)?
export function quoteOnPage(pageText, text) {
  const wanted = comparable(text);
  return wanted.length >= MIN_NOTE_CHARS && comparable(pageText).includes(wanted);
}

// A secret is often shown as a bare value beside its label ("Your temporary
// password: ...", "482915 is your code"). The label, not the value, marks it, so
// the page text around every place the text appears is screened too.
const SECRET_CONTEXT_BEFORE = 100;
const SECRET_CONTEXT_AFTER = 40;
export function noteNearSecret(pageText, text) {
  const haystack = comparable(pageText);
  const needle = comparable(text);
  if (needle.length < MIN_NOTE_CHARS) return false;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    const around = `${haystack.slice(Math.max(0, at - SECRET_CONTEXT_BEFORE), at)} ${haystack.slice(at + needle.length, at + needle.length + SECRET_CONTEXT_AFTER)}`;
    if (looksSecret(around)) return true;
  }
  return false;
}

/** Notes of the run so far: only those the browser verified. */
export function notesTaken(history) {
  return (history ?? [])
    .filter(entry => entry?.decision?.operation === "note" &&
      entry.execution?.executionCompleted === true &&
      entry.execution?.verified === true &&
      typeof entry.execution?.note?.text === "string")
    .map(entry => ({ ...entry.execution.note }));
}

/**
 * May this text be noted now? Returns { text } or { reason }. The page itself is
 * checked later, against the live page, by the agent loop.
 */
export function checkNote(instruction, value, taken = []) {
  if (!noteRequest(instruction)) {
    return { reason: "The instruction does not ask for anything to be noted." };
  }
  const text = normalizeNoteText(value);
  if (text.length < MIN_NOTE_CHARS) {
    return { reason: "A note needs the exact text to keep, copied from the page." };
  }
  if (text.length > MAX_NOTE_CHARS) {
    return { reason: `A note holds at most ${MAX_NOTE_CHARS} characters.` };
  }
  if (taken.length >= MAX_NOTES) {
    return { reason: `At most ${MAX_NOTES} notes are kept in one run.` };
  }
  if (looksSecret(text)) {
    return { reason: "Text that looks like a secret (password, code, card or identity number, key) is never noted." };
  }
  if (taken.some(note => comparable(note.text) === comparable(text))) {
    return { reason: "That text was already noted." };
  }
  return { text };
}

function hostOf(address) {
  try { return new URL(address).host; } catch { return ""; }
}

/** The notes as plain lines, each with the page it came from. */
export function noteLines(notes) {
  return (notes ?? []).map(note => {
    const host = hostOf(note.url);
    return `- ${note.text}${host ? ` (${host})` : ""}`;
  });
}

/**
 * Adds the run's verified notes to a finished result: always as `notes`, and in
 * the text of an answer, so what was noted is shown with where it came from.
 * A result without notes is returned as it is.
 */
export function withNotes(result) {
  const history = result?.execution?.result?.history;
  const notes = notesTaken(history);
  if (notes.length === 0) return result;
  const lines = noteLines(notes);
  const answer = typeof result.answer === "string" && result.answer.trim()
    ? `${result.answer}\n\nNoted during this run:\n${lines.join("\n")}`
    : result.answer;
  return {
    ...result,
    notes,
    ...(answer !== undefined ? { answer } : {})
  };
}

// ---------------------------------------------------------------------------
// Notes kept across runs.
//
// The dashboard keeps the notes a person's runs took in the browser tab, like
// its task history: they are sent with each task and gone when the tab is
// refreshed or closed or the server restarts. Nothing is written to disk. What
// comes from the browser is untrusted, so every note is checked again here, and
// a person can ask to see the saved notes without any website being opened.
// ---------------------------------------------------------------------------

export const MAX_SAVED_NOTES = 50;
const MAX_SAVED_FIELD = 300;

function safeAddress(value) {
  try {
    const url = new URL(String(value ?? ""));
    const plain = (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
    return plain && url.href.length <= MAX_SAVED_FIELD ? url.href : "";
  } catch {
    return "";
  }
}

/** Saved notes from the browser: only well-formed, non-secret, distinct notes. */
export function sanitizeSavedNotes(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const kept = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const text = normalizeNoteText(item.text);
    if (text.length < MIN_NOTE_CHARS || text.length > MAX_NOTE_CHARS || looksSecret(text)) continue;
    const key = comparable(text);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      text,
      url: safeAddress(item.url),
      title: String(item.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120)
    });
  }
  return kept.slice(-MAX_SAVED_NOTES);
}

/** The saved notes with the notes a run took added; the newest are kept. */
export function mergeSavedNotes(saved, taken) {
  return sanitizeSavedNotes([...(Array.isArray(saved) ? saved : []), ...(Array.isArray(taken) ? taken : [])]);
}

// A request to see the notes kept so far. It is a recall only when it asks for
// nothing else: a task that also opens, clicks or notes goes through the browser.
const RECALL_STARTS = [
  /\b(?:show|list|display|read|print|give|tell|recall|remind)\b[^.?!]*?\b(?:my|saved|earlier|previous|stored|kept)\s+(?:(?:saved|earlier|previous|old|stored|kept)\s+)*notes?\b/i,
  /\bwhat\s+notes?\b/i,
  /\bwhat\s+(?:have|did|had)\s+(?:i|we)\s+(?:note|noted|save|saved|write\s+down|written\s+down|jot|jotted)\b/i,
  /\b(?:show|list|display|read|print|give|tell|recall|remind)\b[^.?!]*\b(?:i|we)\s+(?:noted|saved|wrote\s+down|jotted|took|made|kept)\b/i,
  /\bwhat\s+(?:is|are|was|were)\b[^.?!]*\b(?:i|we)\s+(?:noted|saved|wrote\s+down|jotted)\b/i,
  /\bwhat\s+(?:is|are|was|were)\s+(?:in\s+)?(?:my|the)\s+(?:(?:saved|earlier|previous|stored)\s+)*notes?\b/i
];
const BROWSING_WORDS = /\b(?:open|go\s+to|visit|navigate|click|tap|press|scroll|switch|close|fill|type|select|download|log\s*in|sign\s*in|submit)\b|https?:\/\/|\b[a-z0-9-]+\.(?:com|org|net|io|test|dev|app|co|gov|edu)\b/i;

export function recallRequest(instruction) {
  const text = withoutQuotes(instruction);
  return RECALL_STARTS.some(pattern => pattern.test(text)) &&
    !BROWSING_WORDS.test(text) &&
    !noteRequest(instruction);
}

const TOPIC_STOPWORDS = new Set([
  "show", "list", "display", "read", "print", "give", "tell", "recall", "remind", "what", "which", "notes",
  "note", "noted", "saved", "earlier", "previous", "stored", "kept", "have", "that", "this", "the", "and",
  "for", "from", "with", "about", "all", "any", "please", "had", "did", "was", "were", "are", "you", "can",
  "could", "would", "wrote", "written", "down", "jotted", "mine", "made", "also", "only", "just", "every",
  "each", "them", "those", "these", "tab", "browser", "session", "there", "here", "need", "want", "see",
  "forget", "delete", "remove", "clear", "erase", "discard", "wipe", "drop", "everything", "anything", "stop", "keeping"
]);

function topicWords(instruction) {
  const words = String(withoutQuotes(instruction)).toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const topics = [];
  for (const word of words) {
    const stem = word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
    if (!TOPIC_STOPWORDS.has(word) && !TOPIC_STOPWORDS.has(stem) && !topics.includes(stem)) topics.push(stem);
  }
  return topics.slice(0, 6);
}

/**
 * The answer to a recall request, written by code from the saved notes alone:
 * each note exactly as saved, with the page it came from. Words in the request
 * select the notes that mention them; when none does, every note is listed and
 * the answer says so.
 */
export function recallAnswer(instruction, saved) {
  const notes = sanitizeSavedNotes(saved);
  if (notes.length === 0) {
    return {
      shown: [],
      answer: "No notes are saved in this browser tab. Notes a run takes are kept here until the tab is refreshed or closed."
    };
  }
  const words = topicWords(instruction);
  const mentions = note => {
    const haystack = `${note.text} ${note.title} ${hostOf(note.url)}`.toLowerCase();
    return words.some(word => haystack.includes(word));
  };
  const matching = words.length > 0 ? notes.filter(mentions) : notes;
  const quoted = words.map(word => `"${word}"`).join(", ");
  let heading;
  let shown;
  if (words.length === 0) {
    shown = notes;
    heading = `Saved notes (${notes.length}):`;
  } else if (matching.length > 0) {
    shown = matching;
    heading = `Saved notes that mention ${quoted} (${matching.length} of ${notes.length}):`;
  } else {
    shown = notes;
    heading = `No saved note mentions ${quoted}. All ${notes.length} saved notes:`;
  }
  return { shown, answer: `${heading}\n${noteLines(shown).join("\n")}` };
}

/**
 * Adds the notes to keep to a finished result: the saved ones plus this run's,
 * or, when the run forgot some, the notes it left.
 */
export function withSavedNotes(result, saved) {
  if (Array.isArray(result?.keptNotes)) {
    return { ...result, savedNotes: sanitizeSavedNotes(result.keptNotes) };
  }
  return { ...result, savedNotes: mergeSavedNotes(saved, result?.notes) };
}

// A request to forget saved notes. Like a recall it is carried out by code, never
// by the model, and only when it asks for nothing else. The notes must be named
// as the person's own ("my notes", "saved notes", "earlier notes"): "clear the
// notes field" or "delete the notes" is not a request about saved notes.
const FORGET_STARTS = [
  /\b(?:forget|delete|remove|clear|erase|discard|wipe|drop)\b[^.?!]*?\b(?:my|saved|stored|kept|earlier|previous)\s+(?:(?:saved|earlier|previous|old|stored|kept)\s+)*notes?\b(?!\s+(?:(?:field|box|input|textarea|area|section|column|page|text|form|cell|button|link|tab)\b|(?:on|in|at)\s+(?:the|this|that)\s+(?:page|site|website|form|screen)\b))/i,
  /\b(?:forget|delete|remove|erase|discard|wipe)\b[^.?!]*\b(?:what|everything|anything|all)\b[^.?!]*\b(?:i|we)\s+(?:noted|saved|wrote\s+down|jotted)\b/i,
  /\b(?:forget|delete|remove|erase|discard|wipe|clear)\b[^.?!]*\bnotes?\b[^.?!]*\b(?:i|we)\s+(?:saved|noted|took|kept|made)\b/i,
  /\bstop\s+keeping\b[^.?!]*\b(?:my|saved|stored)\s+notes?\b/i
];

export function forgetRequest(instruction) {
  const text = withoutQuotes(instruction);
  return FORGET_STARTS.some(pattern => pattern.test(text)) &&
    !BROWSING_WORDS.test(text) &&
    !noteRequest(instruction) &&
    !recallRequest(instruction);
}

/**
 * Forgets saved notes. With no words to select by, every saved note goes. With
 * words, only the notes that mention all of them go; when none does, nothing is
 * forgotten and the answer says so. The answer lists each note that was removed.
 */
export function forgetNotes(instruction, saved) {
  const notes = sanitizeSavedNotes(saved);
  if (notes.length === 0) {
    return { removed: [], kept: [], answer: "No notes are saved in this browser tab, so there was nothing to forget." };
  }
  const words = topicWords(instruction);
  const mentionsAll = note => {
    const haystack = `${note.text} ${note.title} ${hostOf(note.url)}`.toLowerCase();
    return words.every(word => haystack.includes(word));
  };
  const removed = words.length === 0 ? notes : notes.filter(mentionsAll);
  if (removed.length === 0) {
    const quoted = words.map(word => `"${word}"`).join(", ");
    return {
      removed: [],
      kept: notes,
      answer: `No saved note mentions ${quoted}, so nothing was forgotten. ${notes.length} ${notes.length === 1 ? "note is" : "notes are"} still saved.`
    };
  }
  const kept = notes.filter(note => !removed.includes(note));
  const count = removed.length;
  return {
    removed,
    kept,
    answer: `Forgot ${count} ${count === 1 ? "note" : "notes"}:\n${noteLines(removed).join("\n")}\n${kept.length} ${kept.length === 1 ? "note is" : "notes are"} still saved.`
  };
}
