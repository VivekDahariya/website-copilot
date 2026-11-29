// Answering a question about pages the run opened in tabs of their own.
//
// The tabs are opened and checked by the agent loop (open_tab, verified by the
// browser). Afterwards each tab is read on its own, with the same grounded
// reader used for a single page, and the answers are returned side by side,
// each with the address it came from. Nothing joins the answers into a verdict
// of the model's own: a comparison across sites is left to the reader of the
// result, who can see where each part came from.

import { answerWebpage } from "./webpage-answer.js";
import { openTabRequest, questionAfterTabs, sameSite } from "./tab-operations.js";

const hostOf = url => {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return String(url); }
};

/** The open tabs the run opened for the addresses the instruction named. */
export function openedTabPages(page, instruction, history = []) {
  const named = openTabRequest(instruction)?.addresses ?? [];
  const open = page.context().pages().filter(item => !item.isClosed());
  const used = new Set();
  return named.map(address => {
    const entry = [...history].reverse().find(item =>
      item?.decision?.operation === "open_tab" &&
      item.execution?.executionCompleted === true &&
      item.execution?.verified !== false &&
      sameSite(item.decision.value, address));
    const found = entry
      ? open.find(item => !used.has(item) && item.url() === entry.execution.urlAfter) ??
        open.find(item => !used.has(item) && sameSite(item.url(), address))
      : null;
    if (found) used.add(found);
    return { address, page: found ?? null };
  });
}

export async function readOpenedTabs(page, instruction, execution, options = {}) {
  const question = questionAfterTabs(instruction);
  const base = { instruction, executed: true, execution };
  if (!question) {
    return { ...base, status: "answer_unavailable",
      reason: "No question to answer about the opened pages was found in the instruction." };
  }
  const tabs = openedTabPages(page, instruction, execution.result?.history ?? []);
  const missing = tabs.filter(item => !item.page).map(item => item.address);
  if (missing.length > 0) {
    // Typically a tab the instruction also asked to close: it can no longer be read.
    return { ...base, status: "answer_unavailable",
      reason: `These pages are not open in a tab any more, so they cannot be read: ${missing.join(", ")}.` };
  }

  const parts = [];
  for (const { address, page: tab } of tabs) {
    const reading = await (options.read ?? answerWebpage)(tab, question, {
      ...(options.answerOptions ?? {}),
      navigationCompleted: false
    });
    parts.push({ address, url: tab.url(), host: hostOf(tab.url()), reading });
  }

  const unanswered = parts.filter(item => item.reading?.status !== "answer_ready");
  if (unanswered.length > 0) {
    return { ...base, status: "answer_unavailable",
      reason: "No verified answer for: " + unanswered.map(item =>
        `${item.host} (${item.reading?.reason ?? item.reading?.status ?? "no answer"})`).join("; ") + ".",
      partialAnswers: parts.filter(item => item.reading?.status === "answer_ready")
        .map(item => ({ url: item.url, answer: item.reading.answer })),
      reading: parts };
  }

  const answer = parts.length === 1
    ? parts[0].reading.answer
    : parts.map(item => `${item.host}: ${item.reading.answer}`).join("\n\n");
  return {
    ...base,
    status: "answer_ready",
    answer,
    sourceUrl: parts[0].reading.sourceUrl ?? parts[0].url,
    sourceTitle: parts[0].reading.sourceTitle,
    evidence: {
      method: "per_tab_reading",
      tabs: parts.map(item => ({
        url: item.reading.sourceUrl ?? item.url,
        title: item.reading.sourceTitle,
        evidence: item.reading.evidence
      }))
    },
    sourceUrls: parts.map(item => item.reading.sourceUrl ?? item.url),
    reading: parts
  };
}
