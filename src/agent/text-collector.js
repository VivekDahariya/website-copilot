// Collects the readable text a page shows at each scroll position.
//
// Long lists are often drawn a few rows at a time: rows that scroll out of
// view are removed from the page. Reading the page once, at one position,
// then sees only the rows that happen to be on screen. The collector keeps
// the lines seen at every position, in the order they first appeared, so the
// reader can answer from the whole list. It decides nothing by itself: it
// holds text the browser really showed, and it says plainly when it ran out of
// room, so that a partly collected list is never presented as complete.

export const MAX_COLLECTED_CHARS = 9000;
export const MAX_COLLECTED_LINES = 600;

export function createTextCollector({
  maxChars = MAX_COLLECTED_CHARS,
  maxLines = MAX_COLLECTED_LINES
} = {}) {
  const seen = new Set();
  const lines = [];
  let chars = 0;
  let overflowed = false;
  let positions = 0;

  return {
    add(text) {
      positions += 1;
      for (const raw of String(text ?? "").split(/\r?\n/)) {
        const line = raw.replace(/\s+/g, " ").trim();
        if (!line) continue;
        const key = line.toLowerCase();
        if (seen.has(key)) continue;
        if (lines.length >= maxLines || chars + line.length + 1 > maxChars) {
          overflowed = true;
          continue;
        }
        seen.add(key);
        lines.push(line);
        chars += line.length + 1;
      }
    },
    text() { return lines.join("\n"); },
    get overflowed() { return overflowed; },
    get positions() { return positions; },
    get lineCount() { return lines.length; }
  };
}
