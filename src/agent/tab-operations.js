// Opening and closing browser tabs on request.
//
// Both operations work only from what the user wrote. A page is opened in a
// new tab only when the instruction asks for a new tab and names the address;
// the address the planner proposes must be one of the addresses named, so a
// planner (or a page) cannot send the browser anywhere else. A tab is closed
// only when the instruction asks to close a tab. The browser, not the model,
// then says whether either happened: the new tab's address, the number of
// open tabs.

const ADDRESS =
  String.raw`(?:https?:\/\/[^\s,;"'<>)]+|(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/[^\s,;"'<>)]*)?|(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s,;"'<>)]*)?)`;
const NEW_TAB = String.raw`(?:new|second|another|separate|different|extra|fresh)\s+(?:browser\s+)?(?:tab|window)`;
const OPEN_VERB = String.raw`(?:open|load|visit|launch|go\s+to|navigate\s+to|bring\s+up|show)`;
const NOT_AN_ADDRESS = /\.(?:pdf|png|jpe?g|gif|webp|svg|txt|csv|docx?|xlsx?|pptx?|zip|json|md|js|css|html?|mp[34]|exe)$/i;

const OPEN_PATTERNS = [
  // "open example.org in a new tab"
  new RegExp(String.raw`\b${OPEN_VERB}\s+(?:up\s+)?(${ADDRESS})\s+(?:in|on|within|using)\s+(?:a|an|another|the)?\s*${NEW_TAB}`, "gi"),
  // "open a new tab and go to example.org" / "open a new tab with example.org"
  new RegExp(String.raw`\b(?:open|launch|create|start)\s+(?:up\s+)?(?:a|an|another|one)?\s*${NEW_TAB}\b[^.;,\n]{0,50}?(?:\b${OPEN_VERB}|\bwith|\bat|\bon|\bto|\bfor)\s+(?:the\s+(?:site|page|website)\s+)?(${ADDRESS})`, "gi"),
  // "in a new tab, open example.org"
  // "open example.org in a new tab and example.net in another tab"
  new RegExp(String.raw`(?:\band\b|\bthen\b|,)\s+(?:open\s+)?(${ADDRESS})\s+(?:in|on)\s+(?:a|an|another|the)?\s*${NEW_TAB}`, "gi"),
  // "open example.org and example.net in separate tabs"
  new RegExp(String.raw`\b${OPEN_VERB}\s+(${ADDRESS})\s*(?:,|\band\b|&)\s*(${ADDRESS})\s+(?:in|on)\s+(?:separate|different|new|two|their\s+own)\s+(?:browser\s+)?(?:tabs|windows)`, "gi"),
  // "... and another tab with example.org"
  new RegExp(String.raw`\b(?:another|a\s+(?:second|third))\s+(?:browser\s+)?(?:tab|window)\s+(?:with|for|at|on)\s+(${ADDRESS})`, "gi"),
  new RegExp(String.raw`\b(?:in|on)\s+(?:a|an|another)\s+${NEW_TAB}\b[^.;\n]{0,50}?\b${OPEN_VERB}\s+(?:up\s+)?(${ADDRESS})`, "gi")
];

const CLOSE_TAB =
  /\bclose\s+(?:(?:the|this|that|a|an)\s+)?(?:(?:new|second|other|extra|first|original|current|opened|newly\s+opened|last)\s+)?(?:browser\s+)?(?:tab|window)\b/i;

/** The address as the browser would load it, or null when it is not one. */
export function normalizeAddress(raw) {
  let text = String(raw ?? "").trim().replace(/[.,;:!?)\]]+$/, "");
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    // A bare name is a site, not a file name ("report.pdf" is not a site).
    if (NOT_AN_ADDRESS.test(text.split(/[?#]/)[0])) return null;
    // A machine on this computer is reached without TLS, as a browser does.
    text = (/^(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::|\/|$)/i.test(text)
      ? "http://" : "https://") + text;
  }
  try {
    const url = new URL(text);
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

const key = href => {
  try {
    const url = new URL(href);
    return url.host.replace(/^www\./, "").toLowerCase() +
      url.pathname.replace(/\/+$/, "") + url.search;
  } catch {
    return String(href);
  }
};

/** True when two addresses name the same place (scheme, "www." and a final slash aside). */
export function sameDestination(first, second) {
  const a = normalizeAddress(first);
  const b = normalizeAddress(second);
  return Boolean(a && b && key(a) === key(b));
}

/** True when the page opened is on the site that was asked for (any path). */
export function sameSite(first, second) {
  try {
    const a = new URL(normalizeAddress(first));
    const b = new URL(normalizeAddress(second));
    return a.host.replace(/^www\./, "").toLowerCase() ===
      b.host.replace(/^www\./, "").toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The pages the instruction asks to open in a new tab, in the order written,
 * or null when it does not ask for that.
 */
export function openTabRequest(instruction) {
  const text = String(instruction ?? "");
  const found = [];
  for (const pattern of OPEN_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      for (const raw of match.slice(1).filter(Boolean)) {
        const address = normalizeAddress(raw);
        if (address && !found.some(item => item.href === address)) {
          found.push({ href: address, at: text.indexOf(raw, match.index) });
        }
      }
    }
  }
  if (found.length === 0) return null;
  return { addresses: found.sort((a, b) => a.at - b.at).map(item => item.href) };
}

/**
 * The instruction with the addresses it asks to open taken out. An address is
 * where a tab goes, not the name of a control: its words ("about" in
 * ".../about") must not rank a link of that name on the page.
 */
export function withoutNamedAddresses(instruction) {
  let text = String(instruction ?? "");
  if (!openTabRequest(text)) return text;
  for (const pattern of OPEN_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of String(instruction).matchAll(pattern)) {
      for (const raw of match.slice(1).filter(Boolean)) {
        if (normalizeAddress(raw)) text = text.split(raw).join(" ");
      }
    }
  }
  return text;
}

const READING_CLAUSE =
  /\b(?:and(?:\s+then)?|then|afterwards?)\s+(?:please\s+)?(?=(?:identify|explain|summari[sz]e|describe|read|tell\s+me|report|extract|list|state)\b)/i;

/**
 * What the instruction asks to know once the pages are open ("tell me its
 * title"), as a question of its own, or null when it asks only for the tabs.
 */
export function questionAfterTabs(instruction) {
  const text = String(instruction ?? "");
  if (!openTabRequest(text)) return null;
  const clause = text.match(READING_CLAUSE);
  if (!clause) return null;
  const question = text.slice(clause.index + clause[0].length).trim();
  return question || null;
}

/**
 * True when the instruction asks for nothing but tabs to be opened (and,
 * perhaps, a question about them to answer afterwards): no click, no typing,
 * no other step is named in what is left once addresses and tab words go.
 */
export function onlyOpensTabs(instruction) {
  let text = withoutNamedAddresses(instruction);
  const clause = text.match(READING_CLAUSE);
  if (clause) text = text.slice(0, clause.index);
  text = text.replace(/\b(?:please|open|launch|load|visit|go\s+to|navigate\s+to|show|bring\s+up|up|a|an|another|the|one|in|on|its|own|their|new|second|third|separate|different|extra|fresh|browser|tab|tabs|window|windows|and|then|with|two|both)\b/gi, " ");
  return !/[a-z0-9]/i.test(text.replace(/[^a-z0-9]+/gi, " "));
}

/**
 * True when the instruction asks for tabs to be opened or closed and for
 * nothing else on any page (a question to answer afterwards is not a step).
 * Such a task never needs a control of the page itself.
 */
export function onlyTabOperations(instruction) {
  const text = String(instruction ?? "");
  if (!openTabRequest(text) && !closeTabRequest(text)) return false;
  let rest = withoutTabClose(withoutNamedAddresses(text));
  const clause = rest.match(READING_CLAUSE);
  if (clause) rest = rest.slice(0, clause.index);
  rest = rest.replace(/\b(?:please|open|launch|load|visit|go\s+to|navigate\s+to|show|bring\s+up|up|a|an|another|the|one|in|on|its|own|their|new|second|third|separate|different|extra|fresh|browser|tab|tabs|window|windows|and|then|with|two|both|it|that|this|them|close)\b/gi, " ");
  return !/[a-z0-9]/i.test(rest.replace(/[^a-z0-9]+/gi, " "));
}

/** True when the instruction asks to close a browser tab. */
export function closeTabRequest(instruction) {
  return CLOSE_TAB.test(String(instruction ?? ""));
}

/** The text with every "close the ... tab" clause taken out. */
export function withoutTabClose(text) {
  return String(text ?? "").replace(new RegExp(CLOSE_TAB.source, "gi"), " ");
}

/**
 * The named address the planner's proposal stands for, or null. Only an
 * address from the instruction can be opened, and only once.
 */
export function namedAddressFor(instruction, proposed, alreadyOpened = []) {
  const request = openTabRequest(instruction);
  if (!request) return null;
  const wanted = request.addresses.find(address =>
    sameDestination(address, proposed));
  if (!wanted) return null;
  return alreadyOpened.some(opened => sameDestination(opened, wanted))
    ? null : wanted;
}

/** The named addresses not yet opened in a tab of their own. */
export function addressesStillToOpen(instruction, alreadyOpened = []) {
  const request = openTabRequest(instruction);
  if (!request) return [];
  return request.addresses.filter(address =>
    !alreadyOpened.some(opened => sameDestination(opened, address)));
}

/** Addresses opened (and verified) by earlier open_tab actions of the run. */
export function openedAddresses(history = []) {
  return history
    .filter(entry => entry?.decision?.operation === "open_tab" &&
      entry.execution?.executionCompleted === true &&
      entry.execution?.verified !== false)
    .map(entry => entry.decision.value);
}
