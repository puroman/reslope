import { describe, expect, it, vi } from "vitest";
import { EDITOR_PROTOCOL, LEGACY_MESSAGE_PREFIX } from "@reslope/contracts/editor/protocol";
import { editor, line, mark, nonce, sandbox, settle } from "./dom-harness";

const patch = (el: number, before: string, text: string, saved = before) => ({ el, i: 0, before, text, saved });
const platform = line(1, "站台");
const pair = platform + line(2, "车次");

describe("Connecting to the editor", () => {
  it("delivers the greeting to the private port before any page listener can see it", async () => {
    const page = await sandbox(platform);
    const listener = vi.fn();
    page.win.addEventListener("message", listener);
    const { inbox } = page.connect();
    await settle();
    expect(listener).not.toHaveBeenCalled();
    expect(inbox.slice(0, 2)).toMatchObject([
      { nonce, protocol: EDITOR_PROTOCOL, type: "ready" }, { nonce, protocol: EDITOR_PROTOCOL, type: "stats" },
    ]);
  });

  it.each(["self", "synthetic", "wrong nonce", "wrong protocol", "missing port"] as const)(
    "declines a greeting with %s", async fault => {
      const page = await sandbox(platform);
      const attempts = {
        self: { source: page.win }, synthetic: { trusted: false }, "wrong nonce": { fields: { nonce: "unrelated" } },
        "wrong protocol": { fields: { protocol: "reslope-editor/2" } }, "missing port": { transfer: false },
      };
      const rejected = page.connect(attempts[fault]);
      await settle();
      expect(rejected.inbox).toEqual([]);
      const actual = page.connect();
      await settle();
      expect(actual.last("ready").nonce).toBe(nonce);
      expect(rejected.inbox).toEqual([]);
    },
  );

  it("does not expose the port to a page that replaced Function.call", async () => {
    const page = await sandbox(platform);
    const observed: unknown[] = [];
    const original = Function.prototype.call;
    Function.prototype.call = function (this: () => unknown, receiver: unknown, ...args: unknown[]) {
      if (receiver instanceof MessagePort) observed.push(receiver);
      return Reflect.apply(original, this, [receiver, ...args]);
    };
    try { page.connect(); } finally { Function.prototype.call = original; }
    expect(observed).toEqual([]);
  });

  it("waits for DOMContentLoaded and announces counts before load", async () => {
    const page = await sandbox(`<h1 ${mark(1)}>站台</h1><p ${mark(2, "11")}>北<i></i>南</p><script>var n=9</script>`,
      { loading: true });
    const { inbox } = page.connect();
    await settle();
    expect(inbox).toEqual([]);
    page.fire(page.doc, "DOMContentLoaded");
    await settle();
    expect(inbox).toMatchObject([{ type: "ready" }, { type: "stats", editable: 3, script: 0, structure: 0, copied: 0 }]);
  });

  it("ignores a legacy save sent over a versioned port", async () => {
    const frame = await editor();
    frame.port.postMessage({ type: LEGACY_MESSAGE_PREFIX + "save", nonce });
    await settle();
    expect(frame.inbox.map(m => m.type)).not.toContain("patch");
  });

  it("ignores a save for another session", async () => {
    const frame = await editor();
    await frame.send("save", { nonce: "elsewhere" });
    expect(frame.inbox.map(m => m.type)).not.toContain("patch");
  });
});

describe("Matching save replies to the text that was sent", () => {
  it("reports only changed text, with its original location", async () => {
    const frame = await editor(platform + line(4, "北口"));
    frame.edit(frame.body.lastElementChild!, "西口");
    expect(await frame.save()).toEqual([patch(4, "北口", "西口")]);
  });

  it("retains the second change after a partial acknowledgement", async () => {
    const frame = await editor(pair);
    frame.edit(frame.body.children[0], "月台");
    frame.edit(frame.body.children[1], "列车");
    await settle();
    expect(frame.last("dirty").count).toBe(2);
    await frame.send("saved", { patches: [{ el: 1, i: 0, text: "月台" }] });
    expect(frame.last("dirty").count).toBe(1);
    expect(await frame.save()).toEqual([patch(1, "站台", "月台", "月台"), patch(2, "车次", "列车")]);
  });

  it("keeps typing done after the request in the next save", async () => {
    const frame = await editor(pair);
    const target = frame.body.children[0];
    frame.edit(target, "North");
    expect(await frame.save()).toEqual([patch(1, "站台", "North")]);
    frame.edit(target, "South");
    await frame.send("saved", { patches: [{ el: 1, i: 0, before: "站台", text: "North" }] });
    expect(frame.last("dirty").count).toBe(1);
    expect(await frame.save()).toEqual([patch(1, "站台", "South", "North")]);
  });

  it("keeps an acknowledged deletion relative to the source", async () => {
    const frame = await editor(pair);
    frame.edit(frame.body.children[0], "");
    expect(await frame.save()).toEqual([patch(1, "站台", "")]);
    await frame.send("saved", { patches: [{ el: 1, i: 0, before: "站台", text: "" }] });
    expect(frame.last("dirty").count).toBe(0);
    expect(await frame.save()).toEqual([patch(1, "站台", "", "")]);
  });

  it("clears the count when the author types the original back", async () => {
    const frame = await editor(pair);
    frame.edit(frame.body.children[0], "North");
    frame.edit(frame.body.children[0], "站台");
    await settle();
    expect(frame.last("dirty").count).toBe(0);
  });
});

describe("Which passage belongs to the source", () => {
  const poster = `<section><h1 ${mark(2)}>票价</h1>${line(3, "单程")}</section>`;
  async function withThumbnail() {
    const frame = await editor(poster);
    const panel = frame.doc.createElement("aside");
    panel.innerHTML = "<div><div>" + poster + "</div><div><div>1</div><div>票价</div></div></div>";
    frame.body.append(panel);
    await settle();
    const headings = frame.doc.querySelectorAll("h1");
    expect(headings).toHaveLength(2);
    return { frame, title: headings[0], thumbnail: headings[1] };
  }

  it("edits the original heading with the overview panel open", async () => {
    const { frame, title } = await withThumbnail();
    frame.edit(title, "价格");
    expect(await frame.save()).toEqual([patch(2, "票价", "价格")]);
  });

  it("declines the thumbnail without jumping to the original", async () => {
    const { frame, thumbnail } = await withThumbnail();
    frame.click(thumbnail);
    await settle();
    expect(frame.last("unmappable").reason).toBe("copy");
    expect(frame.active()).toBeNull();
    expect(await frame.save()).toEqual([]);
  });

  it("keeps the first heading editable after ten copies", async () => {
    const frame = await editor(poster);
    const first = frame.body.children[0];
    for (let n = 0; n < 10; n++) frame.body.append(first.cloneNode(true));
    await settle();
    expect(frame.doc.querySelectorAll("h1")).toHaveLength(11);
    frame.edit(first.children[0], "价格");
    expect(await frame.save()).toEqual([patch(2, "票价", "价格")]);
  });

  it("finishes an edit on the original when a copy appears during typing", async () => {
    const frame = await editor(line(7, "市区"));
    const first = frame.body.children[0], span = frame.open(first);
    span.textContent = "郊区";
    frame.body.append(first.cloneNode(true));
    await settle();
    frame.fire(span, "keydown", { key: "Enter" });
    await settle();
    expect(frame.last("dirty").count).toBe(1);
    expect(first.textContent).toBe("郊区");
    expect(await frame.save()).toEqual([patch(7, "市区", "郊区")]);
  });

  it("refuses a surviving clone after the original leaves", async () => {
    const frame = await editor(line(7, "市区"));
    const first = frame.body.children[0];
    frame.body.append(first.cloneNode(true));
    await settle();
    first.remove();
    await settle();
    expect(frame.body.children[0]).not.toBe(first);
    frame.click(frame.body.children[0]);
    await settle();
    expect(frame.last("unmappable").reason).toBe("replaced");
    expect(frame.active()).toBeNull();
  });

  it("recognizes the same node on reinsertion", async () => {
    const frame = await editor(line(7, "市区"));
    const first = frame.body.children[0];
    first.remove();
    await settle();
    frame.body.append(first);
    await settle();
    frame.edit(first, "郊区");
    expect(await frame.save()).toEqual([patch(7, "市区", "郊区")]);
  });

  it.each([{ id: 5, move: false }, { id: 9, move: true }])(
    "remembers the first late arrival when reordered is $move", async ({ id, move }) => {
      const frame = await editor("");
      frame.body.innerHTML = line(id, "抵达");
      const first = frame.body.children[0];
      await settle();
      const copy = first.cloneNode(true) as Element;
      frame.body.append(copy);
      if (move) { first.remove(); frame.body.append(first); }
      await settle();
      expect(frame.body.children[move ? 0 : 1]).toBe(copy);
      frame.click(copy);
      await settle();
      expect(frame.last("unmappable").reason).toBe("copy");
      frame.edit(first, "出发");
      expect(await frame.save()).toEqual([patch(id, "抵达", "出发")]);
    },
  );

  it("disregards an earlier mark from a stored page", async () => {
    const frame = await sandbox('<p data-reslope-text="other:1:1">站台</p>' + platform);
    frame.click(frame.body.children[1]);
    expect(frame.active()?.parentElement).toBe(frame.body.children[1]);
  });

  it("refuses a mark with a blocked first text and an editable second text", async () => {
    const frame = await editor(`<p ${mark(1, "01")}>东<i></i>西</p>`);
    frame.click(frame.body.children[0]);
    await settle();
    expect(frame.active()).toBeNull();
    expect(frame.last("unmappable").reason).toBe("structure");
    expect(frame.last("stats")).toMatchObject({ editable: 1, structure: 1 });
  });

  it("rejects a passage with an extra text node", async () => {
    const frame = await editor(line(2, "轨道"));
    const target = frame.body.children[0];
    target.append(" 新");
    frame.click(target);
    await settle();
    expect(frame.last("unmappable").reason).toBe("structure");
  });

  it("counts and refuses text generated entirely by a script", async () => {
    const frame = await editor("<div>列车进站</div>");
    expect(frame.last("stats")).toMatchObject({ editable: 0, script: 1 });
    frame.click(frame.body.children[0]);
    await settle();
    expect(frame.last("unmappable").reason).toBe("unmarked");
  });
});

describe("Recounting passages on load", () => {
  async function parse(html: string) {
    const frame = await sandbox(html, { loading: true });
    const link = frame.connect();
    frame.fire(frame.doc, "DOMContentLoaded");
    await settle();
    return { ...frame, ...link };
  }

  it("excludes nested annotations inside a cloned slide but counts both new labels", async () => {
    const frame = await parse(`<section><h1 ${mark(2)}>站</h1><p ${mark(3)}>路线<em>名称</em></p><div>注</div></section>`);
    expect(frame.last("stats")).toMatchObject({ editable: 2, script: 2 });
    const panel = frame.doc.createElement("div");
    panel.append(frame.body.children[0].cloneNode(true));
    frame.body.append(panel);
    frame.body.insertAdjacentHTML("beforeend", "<div>1</div><div>站</div>");
    frame.fire(frame.win, "load");
    await settle();
    expect(frame.last("stats")).toMatchObject({ editable: 2, script: 4, copied: 0, structure: 0 });
  });

  it("separates missing originals from passages with a changed structure", async () => {
    const frame = await parse(pair);
    expect(frame.last("stats")).toMatchObject({ editable: 2, structure: 0, copied: 0 });
    const [first, second] = Array.from(frame.body.children);
    frame.body.append(first.cloneNode(true));
    first.remove();
    second.append("额外");
    frame.fire(frame.win, "load");
    await settle();
    expect(frame.last("stats")).toMatchObject({ editable: 0, script: 0, structure: 2, copied: 1 });
  });
});

describe("Plain-text paste", () => {
  async function clipboard() {
    const frame = await editor();
    const span = frame.open(frame.body.children[0]);
    frame.win.getSelection()!.removeAllRanges();
    const paste = (text: string) => frame.fire(span, "paste", {
      clipboardData: { getData: (format: string) => format === "text/plain" ? text : "<b>Ticket</b>" },
    });
    return { frame, span, paste };
  }

  it("uses the native undo stack without inserting text twice", async () => {
    const { frame, span, paste } = await clipboard();
    const insert = vi.fn(() => true);
    frame.doc.execCommand = insert;
    expect(paste("三号").defaultPrevented).toBe(true);
    expect(insert.mock.calls).toEqual([["insertText", false, "三号"]]);
    expect(span.textContent).toBe("站台");
  });

  it.each(["missing", "false", "throws"])("falls back when insertText is %s", async mode => {
    const { frame, span, paste } = await clipboard();
    if (mode === "false") frame.doc.execCommand = () => false;
    if (mode === "throws") frame.doc.execCommand = () => { throw new Error("unsupported"); };
    paste("三号\r\n列车");
    expect(span.textContent).toBe("站台三号 列车");
    expect(span.textContent).not.toContain("<b>");
    await settle();
    expect(frame.last("dirty").count).toBe(1);
  });

  it("includes appended clipboard text in the next patch", async () => {
    const { frame, span, paste } = await clipboard();
    paste("信息");
    frame.fire(span, "keydown", { key: "Enter" });
    expect(await frame.save()).toEqual([patch(1, "站台", "站台信息")]);
  });

  it("replaces just the selected range when native insertion is unavailable", async () => {
    const { frame, span, paste } = await clipboard();
    frame.win.getSelection()!.setBaseAndExtent(span.firstChild!, 0, span.firstChild!, 1);
    paste("月");
    expect(await frame.save()).toEqual([patch(1, "站台", "月台")]);
  });

  it("leaves the page clean if there is no plain text", async () => {
    const { frame, span, paste } = await clipboard();
    paste("");
    await settle();
    expect(span.textContent).toBe("站台");
    expect(frame.inbox.map(message => message.type)).not.toContain("dirty");
  });
});

describe("Interaction with page controls", () => {
  const heading = `<h1 ${mark(1)}>站台</h1>`;
  function observeControls<T extends Awaited<ReturnType<typeof sandbox>>>(page: T) {
    const seen: string[] = [];
    page.doc.addEventListener("keydown", event => seen.push(event.key));
    return { ...page, title: page.body.children[0], seen };
  }
  const presentation = async () => observeControls(await editor(heading));
  const phases = [
    { when: "before", start: async () => observeControls(await sandbox(heading)) },
    { when: "after", start: presentation },
  ];

  it.each(phases)("blocks page shortcuts only while editing $when connection", async ({ start }) => {
    const page = await start();
    page.fire(page.body, "keydown", { key: "ArrowRight" });
    expect(page.seen).toEqual(["ArrowRight"]);
    page.seen.length = 0;
    const span = page.open(page.title);
    for (const key of [" ", "Backspace", "ArrowRight", "ArrowLeft", "PageDown", "o", "f"]) {
      page.fire(span, "keydown", { key });
    }
    expect(page.seen).toEqual([]);
    page.fire(span, "keydown", { key: "Enter" });
    page.fire(page.body, "keydown", { key: "ArrowRight" });
    expect(page.seen).toEqual(["ArrowRight"]);
  });

  it("allows ordinary spaces and reports typing before confirmation", async () => {
    const page = await presentation();
    const span = page.open(page.title);
    page.fire(span, "keydown", { key: " " });
    span.textContent = "站 台";
    page.fire(span, "input");
    await settle();
    expect(page.last("dirty").count).toBe(1);
    expect(page.fire(span, "keydown", { key: " " }).defaultPrevented).toBe(false);
  });

  it.each(phases)("keeps page controls quiet throughout one edit $when connection", async ({ start }) => {
    const page = await start();
    const events = ["click", "mousedown", "pointerdown", "pointerup", "mouseup", "contextmenu", "keyup", "keypress"];
    const listener = vi.fn();
    for (const type of events) page.doc.addEventListener(type, listener);
    const span = page.open(page.title);
    for (const type of events) {
      page.fire(span, type);
      expect(listener, type).not.toHaveBeenCalled();
      expect(page.active()).toBe(span);
    }
  });

  it("does not accept a script-generated double click", async () => {
    const page = await sandbox(platform);
    page.fire(page.body.children[0], "dblclick", {}, false);
    expect(page.active()).toBeNull();
  });

  it.each(["Escape", "Enter"].flatMap(key => [{ key, isComposing: true }, { key, keyCode: 229 }]))(
    "leaves composition in progress for %j", async fields => {
      const page = await sandbox(platform);
      const span = page.open(page.body.children[0]);
      span.textContent = "日本";
      expect(page.fire(span, "keydown", fields).defaultPrevented).toBe(false);
      expect(page.active()).toBe(span);
    },
  );

  it("cancels only the current draft on Escape", async () => {
    const page = await presentation();
    page.edit(page.title, "北");
    const span = page.type(page.title, "南");
    page.fire(span, "keydown", { key: "Escape" });
    expect(page.title.textContent).toBe("北");
    expect(await page.save()).toEqual([patch(1, "站台", "北")]);
  });

  it("keeps Space in the passage when the first mode request confirms edit mode", async () => {
    const page = await presentation();
    await page.send("mode", { preview: false });
    expect(page.last("mode").preview).toBe(false);
    const span = page.open(page.title);
    expect(page.fire(span, "keydown", { key: " " }).defaultPrevented).toBe(false);
    expect(page.seen).toEqual([]);
  });

  it("lets the page handle space in preview and takes it back during the next edit", async () => {
    const page = await presentation();
    await page.send("mode", { preview: true });
    expect(page.last("mode").preview).toBe(true);
    page.click(page.title);
    expect(page.active()).toBeNull();
    page.fire(page.body, "keydown", { key: " " });
    expect(page.seen).toEqual([" "]);
    await page.send("mode", { preview: false });
    expect(page.last("mode").preview).toBe(false);
    page.seen.length = 0;
    page.fire(page.open(page.title), "keydown", { key: " " });
    expect(page.seen).toEqual([]);
  });

  it("keeps a confirmed edit through preview and back", async () => {
    const page = await presentation();
    page.edit(page.title, "下一站");
    await settle();
    expect(page.last("dirty").count).toBe(1);
    await page.send("mode", { preview: true });
    await page.send("mode", { preview: false });
    expect(page.last("mode").preview).toBe(false);
    expect(await page.save()).toEqual([patch(1, "站台", "下一站")]);
  });

  it("commits an open passage on entry to preview", async () => {
    const page = await presentation();
    page.type(page.title, "换乘");
    await page.send("mode", { preview: true });
    expect(page.active()).toBeNull();
    expect(await page.save()).toEqual([patch(1, "站台", "换乘")]);
  });
});

describe("Earlier editor tabs", () => {
  it("advances the source on each key acknowledgement and drops completed changes", async () => {
    const page = await editor(platform, true);
    const [first, second] = page.inbox;
    expect([first.type, second.type]).toEqual([LEGACY_MESSAGE_PREFIX + "ready", LEGACY_MESSAGE_PREFIX + "stats"]);
    const target = page.body.children[0];
    page.edit(target, "北站");
    expect(await page.save()).toEqual([patch(1, "站台", "北站")]);
    page.edit(target, "南站");
    await page.send("saved", { keys: ["1:0"] });
    expect(page.last("dirty").count).toBe(1);
    expect(await page.save()).toEqual([patch(1, "北站", "南站")]);
    page.port.postMessage({ nonce, type: LEGACY_MESSAGE_PREFIX + "saved", keys: ["1:0"] });
    page.port.postMessage({ nonce, type: LEGACY_MESSAGE_PREFIX + "save" });
    await settle();
    expect(page.last("patch").patches).toEqual([]);
    for (const reply of page.inbox) {
      expect(reply).not.toHaveProperty("protocol");
      expect(reply.type.startsWith(LEGACY_MESSAGE_PREFIX)).toBe(true);
    }
  });

  it.each([{ preview: true, play: true }, { play: true }])("accepts the preview request %j", async flags => {
    const page = await editor(platform, true);
    await page.send("mode", flags);
    expect(page.last("mode")).toMatchObject({ playing: true, previewing: true });
    page.click(page.body.children[0]);
    expect(page.active()).toBeNull();
  });

  it("refuses repeated wording but opens a unique passage", async () => {
    const page = await editor(platform + line(2, " 站台 ") + line(3, "出站"), true);
    page.click(page.body.children[1]);
    await settle();
    expect(page.last("unmappable").reason).toBe("unmarked");
    expect(page.active()).toBeNull();
    page.click(page.body.children[2]);
    expect(page.active()).not.toBeNull();
  });
});
