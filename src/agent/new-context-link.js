import { resolveElement } from "../observer/dom-observer.js";

// How long to wait for the browser to show a tab that a link asked for.
// The wait ends the moment the tab appears; the bound only matters when the
// link opens nothing (for example a blocked popup).
export const NEW_TAB_WAIT_MS = 4000;

const SAME_CONTEXT = new Set(["", "_self", "_parent", "_top"]);

// Does a link with this target open a browsing context of its own? The link's
// own target decides; a page-wide <base target> applies only when the link has
// none. A name that belongs to a frame on the page loads into that frame, and
// a link that downloads opens nothing.
export function targetOpensNewContext({
  target = "", baseTarget = "", download = false, frameNames = []
} = {}) {
  if (download) return false;
  const own = String(target ?? "").trim();
  const effective = (own || String(baseTarget ?? "").trim()).toLowerCase();
  if (SAME_CONTEXT.has(effective)) return false;
  return !frameNames.some(name => String(name).trim().toLowerCase() === effective);
}

// Reads the link from the live page, at the moment it is clicked. Best effort:
// when the page cannot be read the answer is "no", which is the behaviour the
// agent had before this check existed.
export async function linkOpensNewContext(page, ref) {
  try {
    const handle = await resolveElement(page, ref);
    const facts = await handle.evaluate(element => {
      if (element.tagName !== "A") return null;
      return {
        target: element.getAttribute("target") ?? "",
        baseTarget: document.querySelector("base[target]")?.getAttribute("target") ?? "",
        download: element.hasAttribute("download"),
        frameNames: [...document.querySelectorAll("iframe[name], frame[name]")]
          .map(frame => frame.getAttribute("name") ?? "")
          .concat(window.name ? [window.name] : [])
      };
    });
    return facts !== null && targetOpensNewContext(facts);
  } catch {
    return false;
  }
}

// Polls until the condition holds or the time is up. Returns whether it held.
export async function waitUntil(condition, timeoutMs, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return condition();
}
