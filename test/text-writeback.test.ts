// @ts-expect-error The installed jsdom package has no declarations.
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { TEXT_MARK } from "@reslope/contracts/editor/protocol";
import {
  applyTextPatches, escapeText, markEditableText, MAX_PATCH_TEXT_LENGTH, scanEditableText, type TextPatch,
} from "@reslope/contracts/editor/text-writeback";
import { untidyPages } from "./untidy-pages";

// A page sends the element number from its mark and the ordinal among direct text children.
function click(source: string, selector: string, text: string, i = 0): TextPatch {
  const { window } = new JSDOM("<!doctype html>" + markEditableText(source), { runScripts: "dangerously" });
  try {
    const node: Element = window.document.querySelector(selector)!;
    const [key, id, mask] = node.getAttribute(TEXT_MARK)!.split(":");
    expect(key).toBe("");
    expect(mask[i]).toBe("1");
    const direct = Array.from(node.childNodes).filter(child => child.nodeType === window.Node.TEXT_NODE);
    return { el: Number(id), i, before: direct[i].nodeValue!, text };
  } finally {
    window.close();
  }
}

describe("Saving a passage selected in a parsed page", () => {
  // Brackets locate the only source bytes that may change, independently of the scanner.
  it.each([
    ["misnested bold", "<body><b><p>Gate</b>«Gate»</p></body>", "p", "Exit", "Exit"],
    ["nested emphasis", "<body><p>x <b>x <i>«x »</i>x </b>x </p></body>", "i", "Y", "Y"],
    ["short comment", "<body><!--><p>«Map»</p><!-- map --></body>", "p", "List", "List"],
    ["bang comment", "<body><!-- note --!><p>«Map»</p><!-- map --></body>", "p", "List", "List"],
    ["fallback and frame", "<body><noscript><p>Bus</noscript><iframe><p></iframe><p>«Bus»</p></body>", "body > p", "Cab", "Cab"],
    ["mixed references", "<body><p>«Th&eacute; AT&T &copy 2026 &#x1F680;»</p></body>", "p", "Thé", "Thé"],
    ["decimal and named references", "<p>«Bus &amp; Rail&nbsp;·&#8212;»</p>", "p", "Route", "Route"],
    ["BOM and CRLF", "\uFEFF<body>\r\n<p>🚀</p>\r\n<p>«大阪»</p></body>", "p + p", "京都", "京都"],
    ["preformatted first newline", "<body><pre>\n«\n  east»</pre></body>", "pre", "\n  west", "\n  west"],
    ["reference after a dropped newline", "<body><pre>\n«&lt;a> x»</pre></body>", "pre", "<b> z", "&lt;b&gt; z"],
    ["body tail", "<body><p>In</p>«Out\n»</body>\n</html>\n", "body", "Away\n\n\n", "Away\n"],
    ["table interrupts paragraph", "<body><p>Go<table><tr><td>«Go»</table>Go</p></body>", "td", "Stop", "Stop"],
    ["unclosed list item", "<ul>\n<li>北\n<li>«南\n»</ul>", "li + li", "東\n", "東\n"],
    ["literal comparison", "<p>«x < y 成立»</p>", "p", "x < y 总成立", "x &lt; y 总成立"],
    ["markup as text", "<p>«安全»</p>", "p", "<script>run()</script> & <b>", "&lt;script&gt;run()&lt;/script&gt; &amp; &lt;b&gt;"],
    ["script updates a sibling", '<body><h1>«出发»</h1><div id="n">0</div><script>\ndocument.getElementById("n").textContent = 3 < 4 ? "A" : "B";\n</script></body>', "h1", "到达", "到达"],
    ["author formatting", `<html>\n  <head><style>p{color:blue}</style></head>\n  <body>\n    <!-- station -->\n    <p class="stop" data-id='7'>«Port»</p>\n  </body>\n</html>\n`, "p", "Station", "Station"],
  ])("%s", (_, sample, selector, entered, replacement) => {
    const [left, original, right] = sample.split(/[«»]/);
    const source = left + original + right;
    const action = click(source, selector, entered);
    const saved = applyTextPatches(source, [action]);
    expect(saved).toEqual({ html: left + replacement + right, applied: [action], skipped: [] });
    expect(scanEditableText(saved.html).size).toBe(scanEditableText(source).size);
  });

  it("edits both sides of a child and the child itself in submission order", () => {
    const source = "<p>前 <b>中</b> 后</p>";
    const changes = [click(source, "p", "北 ", 0), click(source, "p", " 南", 1), click(source, "b", "站")];
    expect(applyTextPatches(source, changes)).toEqual({
      html: "<p>北 <b>站</b> 南</p>", applied: changes, skipped: [],
    });
  });

  it("grows and shrinks Chinese passages around an untouched item", () => {
    const list = "<ul><li>港口</li><li>河流</li><li>森林</li></ul>";
    const changes = [click(list, "li", "港口附近的新车站"), click(list, "li:last-child", "林")];
    expect(applyTextPatches(list, changes).html).toBe("<ul><li>港口附近的新车站</li><li>河流</li><li>林</li></ul>");
  });
});

describe("Element numbers shared with existing pages", () => {
  it("uses the supplied key on both the paragraph and its inline label", () => {
    const marked = markEditableText("<p>Take <b>Line 6</b> north</p>", "preview");
    expect(marked).toBe(`<p ${TEXT_MARK}="preview:0:11">Take <b ${TEXT_MARK}="preview:1:1">Line 6</b> north</p>`);
  });

  it.each([
    ["heading and inline", "<html><body><h1>图</h1><p>东 <b>港</b> 西</p></body></html>", { 2: ["图"], 3: ["东 ", " 西"], 4: ["港"] }],
    ["BOM before body", "\uFEFF<body>旅</body>", { 0: ["旅"] }],
    ["comparison", "<p>2 < 3 成立</p>", { 0: ["2 < 3 成立"] }],
    ["list", "<ul>\n<li>东\n<li>西\n</ul>", { 1: ["东\n"], 2: ["西\n"] }],
    ["paragraphs", "<div><p>oak<p>ash<p>pine</div>", { 1: ["oak"], 2: ["ash"], 3: ["pine"] }],
    ["cells", "<table><tr><td>北<td>南</table>", { 2: ["北"], 3: ["南"] }],
    ["definition", "<dl><dt>路<dd>道路</dl>", { 1: ["路"], 2: ["道路"] }],
    ["interrupted paragraph", "<body><p>x<div>y</div>z</p><p>w</p></body>", { 0: ["z"], 1: ["x"], 2: ["y"], 3: ["w"] }],
    ["EOF", "<div><p>终点", { 1: ["终点"] }],
    ["nested lists", "<ul><li>东<ul><li>西</ul></ul>", { 1: ["东"], 3: ["西"] }],
    ["foster parenting", "<table>路<tr><td>站</table>", { 2: ["站"] }],
    ["link slash", "<body><a href=/>Map</a><p>End</p></body>", { 1: ["Map"], 2: ["End"] }],
    ["HTML slash", "<body><div/>Map<p>End</p></body>", { 1: ["Map"], 2: ["End"] }],
    ["SVG slash", "<body><svg><rect x='5'/></svg><p>港</p></body>", { 2: ["港"] }],
    ["unquoted attribute", '<body><div data-id=q"r>Map</div><p>End</p></body>', { 1: ["Map"], 2: ["End"] }],
    ["closing attribute", '<body><div>图</div data-id=">"><p>End</p></body>', { 1: ["图"], 2: ["End"] }],
  ] as const)("%s", (_, source, expected) => {
    const original = Object.fromEntries(Array.from(scanEditableText(source), ([key, slot]) =>
      [key, slot.texts.map(range => source.slice(range.start, range.end))]));
    expect(original).toEqual(expected);
  });

  it.each(["xmp", "noembed", "noframes", "plaintext", "textarea", "select", "iframe", "object", "canvas", "math"])(
    "excludes %s content", tag => {
      const source = `<body><${tag}>river &amp; road</${tag}></body>`;
      expect(scanEditableText(source).size).toBe(0);
      expect(markEditableText(source)).toBe(source);
    },
  );

  it("leaves head, SVG and template subtrees untouched", () => {
    const source = "<html><head><title>Rail</title></head><body><svg><text>Line</text></svg><template><p>Sketch</p></template><p>站</p></body></html>";
    const slots = Array.from(scanEditableText(source).values());
    expect(slots.map(s => s.texts.map(t => t.value))).toEqual([["站"]]);
    expect(markEditableText(source)).toBe(source.replace("<p>站", `<p ${TEXT_MARK}=":${slots[0].el}:1">站`));
  });

  it.each([
    ['<div class="map">', "</div>", 1],
    ['<body><script>if(x<y){let z="</p>"}</script><style>b{content:"<"}</style>', "</body>", 1],
    ['<body><script>const link="</scriptx> <b>station</b>";</script>', "</body>", 1],
    ["<html><head><title>Line</title></head><body><script>start()</script>", "</body></html>", 3],
  ] as const)("inserts one mark after %s", (prefix, suffix, id) => {
    const source = prefix + "<p>站台</p>" + suffix;
    expect(markEditableText(source)).toBe(`${prefix}<p ${TEXT_MARK}=":${id}:1">站台</p>${suffix}`);
  });
});

describe("Write receipts", () => {
  const page = "<p>码头</p><div>桥梁</div>";
  const first = { el: 0, i: 0, before: "码头", text: "车站" };
  const excess = "路".repeat(MAX_PATCH_TEXT_LENGTH + 1);

  const malformed = [
    ["null", null],
    ["missing strings", { el: "0", i: 0 }],
    ["numeric text", { el: 0, i: 0, before: 1, text: 2 }],
    ["primitive", "change"],
  ] as const;

  it.each([
    ...malformed,
    ["string index", { ...first, el: "0" }],
    ["fractional child", { ...first, i: 0.5 }],
    ["non-string replacement", { ...first, text: false }],
  ] as const)("discards malformed input with %s", (_, invalid) => {
    expect(applyTextPatches(page, [invalid])).toEqual({ html: page, applied: [], skipped: [] });
  });

  it("discards a batch of malformed edits without issuing receipts", () => {
    const batch = malformed.map(([, value]) => value);
    expect(applyTextPatches(page, batch)).toEqual({ html: page, applied: [], skipped: [] });
  });

  it.each([
    ["stale text", { before: "临时" }],
    ["missing element", { el: 999 }],
    ["missing child", { i: 7 }],
    ["long replacement", { text: excess }],
    ["long prior value", { before: excess }],
  ] as const)("reports %s without writing", (_, overrides) => {
    const rejected = { ...first, ...overrides };
    expect(applyTextPatches(page, [rejected])).toEqual({ html: page, applied: [], skipped: [rejected] });
  });

  it("enforces the comparison budget even when long text matches", () => {
    const source = `<p>${excess}</p>`;
    const action = { ...first, before: excess };
    expect(applyTextPatches(source, [action])).toEqual({ html: source, applied: [], skipped: [action] });
  });

  it("accepts exactly 100,000 units", () => {
    expect(MAX_PATCH_TEXT_LENGTH).toBe(100_000);
    const action = { ...first, text: "x".repeat(100_000) };
    expect(applyTextPatches("<p>码头</p>", [action])).toEqual({
      applied: [action], skipped: [], html: `<p>${action.text}</p>`,
    });
  });

  it("reports a duplicate and retains the first replacement", () => {
    const later = { ...first, text: "铁道" };
    expect(applyTextPatches(page, [first, later])).toEqual({
      html: "<p>车站</p><div>桥梁</div>", applied: [first], skipped: [later],
    });
  });

  it("retains the first edit when its neighbour is stale", () => {
    const stale = { ...first, el: 1 };
    expect(applyTextPatches(page, [first, stale])).toEqual({
      html: "<p>车站</p><div>桥梁</div>", applied: [first], skipped: [stale],
    });
  });

  it("applies a later neighbour after an oversized edit", () => {
    const invalid = { ...first, text: excess }, second = { ...first, el: 1, before: "桥梁" };
    expect(applyTextPatches(page, [invalid, second])).toEqual({
      html: "<p>码头</p><div>车站</div>", applied: [second], skipped: [invalid],
    });
  });

  it("marks a range spanning an ignored closing tag as unwritable", () => {
    const source = "<body><p>rail</b> yard</p></body>";
    const action = { ...first, el: 1, before: "rail yard" };
    expect(markEditableText(source)).toBe(source.replace("<p>", `<p ${TEXT_MARK}=":1:0">`));
    expect(applyTextPatches(source, [action])).toEqual({ html: source, applied: [], skipped: [action] });
  });

  it("keeps entity spelling after an undo", () => {
    const source = "<p>Bus&nbsp;&amp;&#32;Rail</p>";
    const before = "Bus\u00a0& Rail";
    const undo = { ...first, before, text: before, saved: "Bus" };
    expect(applyTextPatches(source, [undo])).toEqual({ html: source, applied: [undo], skipped: [] });
  });
});

function passages(source: string) {
  return Array.from(scanEditableText(source).values()).flatMap(({ el, texts }) =>
    texts.map(({ value, start, end, writable }, i) => ({ el, i, value, start, end, writable })));
}

describe("Accounting for every direct text node", () => {
  it.each([
    "<p>雨</p><div>雪</div><span>风</span>",
    "<ul>\n<li>早\n<li>中\n<li>晚\n</ul>",
    "<div><p>tram<p>bus<p>ferry</div><h1>出发</h1>",
    "<table><tr><td>in<td>out</table><p>尾</p>",
  ])("returns every valid and invalid address for %s", source => {
    const edits = passages(source).map(({ el, i, start, end }) => ({ el, i, text: `站${el}-${i}`, before: source.slice(start, end) }));
    const invalid = [{ ...edits[0], el: 9999 }, { ...edits[0], i: 42 }];
    const result = applyTextPatches(source, [...edits, ...invalid]);
    expect(result.applied).toEqual(edits);
    expect(result.skipped).toEqual(invalid);
    expect(passages(result.html).map(({ el, i, start, end }) => [el, i, result.html.slice(start, end)]))
      .toEqual(edits.map(({ el, i, text }) => [el, i, text]));
  });

  it.each(["<div>\n  <p>北</p>\n  <p>南</p>\n</div>", "<div>北<p>东</p>\n  <p>西</p>\n</div>"])(
    "retains whitespace in %s", source => {
      const same = passages(source).map(({ el, i, value }) => ({ el, i, before: value, text: value }));
      expect(applyTextPatches(source, same)).toEqual({ html: source, applied: same, skipped: [] });
    },
  );

  it("writes one range at a time across 2,000 generated pages", () => {
    let count = 0;
    for (const source of untidyPages(2000)) {
      const entries = passages(source);
      const visible = entries.map(({ el, i, value }) => ({ el, i, value }));
      for (const [position, entry] of entries.entries()) {
        if (!entry.writable || !entry.value.trim()) continue;
        const { el, i, value: before, start, end } = entry;
        const text = "Stop <&> " + before;
        const change = { el, i, before, text };
        const result = applyTextPatches(source, [change]);
        expect(result.applied, source).toEqual([change]);
        expect(result.skipped, source).toEqual([]);
        expect(result.html.startsWith(source.slice(0, start)), source).toBe(true);
        expect(result.html.endsWith(source.slice(end)), source).toBe(true);
        const wanted = visible.slice();
        wanted[position] = { el, i, value: text };
        expect(passages(result.html).map(({ el, i, value }) => ({ el, i, value })), source).toEqual(wanted);
        count++;
      }
    }
    expect(count).toBeGreaterThan(2000);
  });
});

it.each([
  ["road & rail < sea > air", "road &amp; rail &lt; sea &gt; air"],
  ["up\r\ndown", "up\ndown"],
  ["at\rsea", "at\nsea"],
  ["dock\u0007side", "dockside"],
])("encodes plain text %j", (value, output) => {
  expect(escapeText(value)).toBe(output);
});
