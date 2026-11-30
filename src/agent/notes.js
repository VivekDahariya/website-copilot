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
