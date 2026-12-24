/** `end`: the last words of a passage that is too long to keep whole. Then `exact` holds only its beginning. */
export type Quote = { exact: string; end?: string; prefix?: string; suffix?: string };

/** The one reading of page text used to quote, compare and find it again. Controls and hidden text never leave the page. */
export function bridgeText() {
  const LIMIT = 100_000, QUOTE = 2_000, BEGINNING = 1_700, CONTEXT = 200;
  const omitted = "input,textarea,select,form,[hidden],[aria-hidden='true'],script,style,noscript,template,[data-artifact-comment-overlay]";
  const excluded = `${omitted},button,[contenteditable]`;
  type Place = { node: Node; offset: number };

  /** `joined` is the reading of early comments: no gaps between blocks, and buttons included. */
  function read(root: Element, limit = LIMIT, joined = false) {
    let text = "", nodes = 10_000;
    const places: (Place | null)[] = [];
    const skip = joined ? omitted : excluded;
    const add = (char: string, place: Place | null) => {
      if (text.length >= limit || (char === " " && (!text || text.endsWith(" ")))) return;
      text += char; places.push(place);
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node =>
      node instanceof Element && (node.matches(skip) || (!joined && getComputedStyle(node).display === "none")) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
    const gap = (node: Element) => { if (!joined && (node.tagName === "BR" || /^(block|flow-root|list-item|flex|grid|table)/.test(getComputedStyle(node).display))) add(" ", null); };
    const descend = () => {
      if (!walker.firstChild()) return;
      do {
        const node = walker.currentNode;
        if (node instanceof Element) { gap(node); descend(); gap(node); continue; }
        const value = node.nodeValue ?? "";
        for (let offset = 0; offset < value.length && text.length < limit; offset++) add(/\s/.test(value[offset]) ? " " : value[offset], { node, offset });
      } while (--nodes > 0 && text.length < limit && walker.nextSibling());
      walker.parentNode();
    };
    if (!root.closest(skip)) descend();
    return { text, places };
  }

  const shorten = (exact: string): Quote => exact.length <= QUOTE ? { exact } : { exact: exact.slice(0, BEGINNING).trimEnd(), end: exact.slice(-CONTEXT).trimStart() };

  /** The selected words with their surroundings, or null when nothing in the range may be quoted. */
  function quote(root: Element, range: Range): Quote | null {
    const { text, places } = read(root);
    const readable = places.flatMap((place, index) => place ? [index] : []);
    // Halving keeps the number of DOM comparisons small on a long page.
    const from = (container: Node, offset: number) => {
      const edge = document.createRange(); edge.setStart(container, offset);
      let low = 0, high = readable.length;
      while (low < high) {
        const middle = (low + high) >>> 1, place = places[readable[middle]]!;
        if (edge.comparePoint(place.node, place.offset) < 0) low = middle + 1; else high = middle;
      }
      return low;
    };
    const first = from(range.startContainer, range.startOffset), after = from(range.endContainer, range.endOffset);
    if (first >= after) return null;
    const start = readable[first], end = readable[after - 1] + 1, exact = text.slice(start, end).trim();
    if (!exact) return null;
    return { ...shorten(exact), prefix: text.slice(0, start).trimEnd().slice(-CONTEXT), suffix: text.slice(end).trimStart().slice(0, CONTEXT) };
  }

  function find(root: Element, { exact, end: ending, prefix = "", suffix = "" }: Quote): Range | null {
    const { text, places } = read(root);
    for (let at = text.indexOf(exact); at >= 0; at = text.indexOf(exact, at + 1)) {
      if (!text.slice(Math.max(0, at - CONTEXT - 1), at).trimEnd().endsWith(prefix)) continue;
      const followed = (end: number) => text.slice(end, end + CONTEXT + 1).trimStart().startsWith(suffix);
      let end = at + exact.length;
      if (ending) {
        let last = text.indexOf(ending, end);
        while (last >= 0 && !followed(last + ending.length)) last = text.indexOf(ending, last + 1);
        if (last < 0) continue;
        end = last + ending.length;
      } else if (!followed(end)) continue;
      const found = places.slice(at, end).filter(place => place !== null);
      if (!found.length) return null;
      const range = document.createRange(), last = found[found.length - 1];
      range.setStart(found[0].node, found[0].offset); range.setEnd(last.node, last.offset + 1);
      return range;
    }
    return null;
  }

  return {
    excluded, quote, find, shorten,
    excerpt: (root: Element) => read(root, QUOTE).text.trim(),
    contains: (root: Element, exact: string) => read(root).text.includes(exact) || read(root, LIMIT, true).text.includes(exact),
  };
}
