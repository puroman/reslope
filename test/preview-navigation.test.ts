import { describe, expect, it, onTestFinished, vi } from "vitest";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { externalDestination, platformDestination } from "@reslope/contracts/preview-navigation";
import { navigationScript } from "@/lib/viewing/navigation";

const host = "https://hub.example";
const current = host + "/api/preview/site/nested.html?v=old";
const library = "/c/collection_123";
const jump = "/s/site?version=ver_1#comment=thread_1";
const thread = "/v/share?thread=thread_1&message=msg_1&comments=all";
const oversized = "x".repeat(129);

describe("Addresses the reader can open", () => {
  it.each([
    "/", "/account", library, jump, thread,
    "/s/site-123?version=ver_1&collection=collection_123&presentation=1",
    "/v/share_123?version=ver_2&presentation=1",
  ])("accepts %s without changing it", path => {
    expect(platformDestination(path)).toBe(path);
  });

  it.each([
    ["/me?return_to=/api/v1/auth/logout", "/me"],
    ["/c/library?q=one+two&folder=root#comment=hidden", "/c/library?folder=root&q=one+two"],
    ["/c/library?q=one%7Ftwo", "/c/library"],
    ["/c/collection_123?folder=folder_1&q=hello%20world&return_to=https://evil.example", "/c/collection_123?folder=folder_1&q=hello+world"],
    ["/c/collection_123?thread=thread_1&message=msg_1&comments=all#comment=thread_1", library],
    ["/s/site?comments=1&message=x&presentation=1&collection=y&version=z", "/s/site?version=z&collection=y&presentation=1&message=x&comments=1"],
    ["/s/site?thread=thread_1&message=msg_1&comments=all#comment=thread_2&ignored=1", "/s/site?thread=thread_1&message=msg_1&comments=all#comment=thread_2"],
    ["/s/site?published=1&version=../secret&presentation=2#ignored", "/s/site"],
    ["/s/site?thread=..%2Fsecret&message=msg%0A1&comments=unexpected#comment=%2Fapi%2Fauth%2Flogout", "/s/site"],
    [`/s/site?thread=${oversized}&message=${oversized}#comment=${oversized}`, "/s/site"],
    ["/v/link?collection=x&comments=all&thread=first&thread=other&version=v#comment=a", "/v/link?version=v&thread=first&comments=all#comment=a"],
    ["/v/share?thread=&message=&comments=all#comment=", "/v/share?comments=all"],
  ])("retains the first permitted fields in reader order for %s", (input, output) => {
    expect(platformDestination(input)).toBe(output);
  });

  it.each([
    null, {}, "", "/me?value=" + "a".repeat(2048), "/api/v1/auth/logout", "/oauth/authorize", "/s/site/edit", "/c/", "/c/../me",
    "/c/%2e%2e", "/c/site%2fedit", "//evil.example/c/site", "https://hub.example/c/site", "/c/site\\evil", "/c/site\n",
  ])("declines the internal destination %j", value => {
    expect(platformDestination(value)).toBeNull();
  });

  it.each([
    ["https://claude.ai/artifact/KHf", "https://claude.ai/artifact/KHf"],
    ["http://example.com", "http://example.com/"],
  ])("resolves an outside web address %s", (link, expected) => {
    expect(externalDestination(link, host)).toBe(expected);
  });

  it.each([
    null, {}, "javascript:alert(1)", "data:text/html,x", "mailto:a@b.c", "https://u:p@claude.ai/",
    "https://hub.example/api/v1/auth/logout", "/relative", "https://claude.ai/\n", "https://x.example/" + "x".repeat(2048),
  ])("declines the external destination %j", value => {
    expect(externalDestination(value, host)).toBeNull();
  });
});

type Gesture = MouseEventInit & { type?: string; cancelled?: boolean };
type Attributes = { download?: string; target?: string };
const middle = { type: "auxclick", button: 1 };

// Let the DOM dispatch through the page and back to the window. The test owns the
// timers so it can inspect the href both during a click and after cleanup.
function documentWithLink(href: string, mount?: string, target?: string, files?: string) {
  const { window: frame } = new JSDOM('<base href="/api/preview/site~credential/"><a>Go</a>', {
    url: current + "#previous", runScripts: "outside-only",
  }) as { window: Window & typeof globalThis };
  onTestFinished(() => frame.close());
  const anchor = frame.document.querySelector("a")!;
  anchor.setAttribute("href", href);
  if (target) frame.document.querySelector("base")!.target = target;

  const timers: Array<() => void> = [];
  Object.defineProperty(frame, "setTimeout", { value: (task: () => void) => timers.push(task) });
  const postMessage = vi.fn();
  if (mount !== undefined) Object.defineProperty(frame, "parent", { value: { postMessage } });
  const bootstrap = navigationScript(mount ?? "", files);
  frame.eval(bootstrap.slice(bootstrap.indexOf(">") + 1, bootstrap.lastIndexOf("<")));
  if (mount !== undefined) {
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: "artifact:platform-navigation-ready" }, host);
    postMessage.mockClear();
  }
  function enable(files?: boolean) {
    frame.dispatchEvent(new frame.MessageEvent("message", {
      source: frame.parent, origin: host, data: { type: "artifact:platform-navigation-enabled", files },
    }));
  }
  function click(attrs: Attributes = {}, gesture: Gesture = {}) {
    for (const [name, value] of Object.entries(attrs)) anchor.setAttribute(name, value);
    const { type = "click", cancelled, ...options } = gesture;
    const event = new frame.MouseEvent(type, { bubbles: true, cancelable: true, ...options });
    if (cancelled) event.preventDefault();
    const prevent = vi.spyOn(event, "preventDefault");
    anchor.dispatchEvent(event);
    return prevent.mock.calls.length > 0;
  }
  return {
    anchor, click, enable, postMessage,
    history: (event: string) => frame.dispatchEvent(new frame.Event(event)),
    finish: () => timers.splice(0).forEach(task => task()),
  };
}

describe("A fragment belongs to the loaded page, even with a different base", () => {
  it("uses an encoded fragment for navigation and then restores the source verbatim", () => {
    const text = "  #安装  ";
    const page = documentWithLink(text);
    page.click();
    expect(page.anchor.getAttribute("href")).toBe(current + "#%E5%AE%89%E8%A3%85");
    page.finish();
    expect(page.anchor.getAttribute("href")).toBe(text);
  });

  it.each(["popstate", "hashchange"])("only restores once when %s comes before the timer", event => {
    const page = documentWithLink("#target");
    page.click();
    const corrected = current + "#target";
    expect(page.anchor.getAttribute("href")).toBe(corrected);
    page.history(event);
    expect(page.anchor.getAttribute("href")).toBe("#target");
    page.anchor.setAttribute("href", corrected);
    page.history(event);
    page.finish();
    expect(page.anchor.getAttribute("href")).toBe(corrected);
  });

  it("keeps a new fragment written by the page", () => {
    const page = documentWithLink("#old");
    page.click();
    page.anchor.setAttribute("href", "#new");
    page.finish();
    expect(page.anchor.getAttribute("href")).toBe("#new");
  });

  it("lets the link override an inherited new tab target", () => {
    const page = documentWithLink("#x", undefined, "_blank");
    page.click();
    expect(page.anchor.getAttribute("href")).toBe("#x");
    page.click({ target: "_self" });
    expect(page.anchor.getAttribute("href")).toBe(current + "#x");
  });

  const untouched: [string, Attributes, Gesture][] = [
    ["other.html#x", {}, {}], ["#x", { download: "" }, {}], ["#x", { target: "_blank" }, {}],
    ["#x", {}, { ctrlKey: true }], ["#x", {}, { metaKey: true }], ["#x", {}, { shiftKey: true }],
    ["#x", {}, { altKey: true }], ["#x", {}, { button: 1 }], ["#x", {}, { cancelled: true }],
  ];
  it.each(untouched)("leaves %s as written for %j and %j", (href, attributes, action) => {
    const page = documentWithLink(href);
    expect(page.click(attributes, action)).toBe(false);
    expect(page.anchor.getAttribute("href")).toBe(href);
  });
});

const mounted = "/reslope";
const outside = "https://claude.ai/artifact/KHf?x=1#y";

function follow(href: string, mount: string, attributes?: Attributes, gesture?: Gesture, baseTarget?: string) {
  const page = documentWithLink(href, mount, baseTarget);
  page.enable();
  const prevented = page.click(attributes, gesture);
  page.finish();
  return { prevented, sent: page.postMessage.mock.calls };
}

function reader(path: string, newTab = false) {
  return { prevented: true, sent: [[{ type: "artifact:platform-navigation", path, newTab }, host]] };
}
const unchanged = { prevented: false, sent: [] };

describe("Saving a file of a package", () => {
  const root = "/api/preview/site~credential/";
  function press(href: string, { attributes = { download: "" }, gesture, files = root, able = true }: { attributes?: Attributes; gesture?: Gesture; files?: string | null; able?: boolean } = {}) {
    const page = documentWithLink(href, "", undefined, files ?? undefined);
    page.enable(able || undefined);
    const prevented = page.click(attributes, gesture);
    return { prevented, sent: page.postMessage.mock.calls };
  }
  it.each([["data/a%20b%C3%A9.csv?x#y", "data/a bé.csv"], [root + "x.zip", "x.zip"], ["https://hub.example" + root + "x.zip", "x.zip"], [".env", ".env"]])("tells the reader the path of %s", (href, path) => {
    expect(press(href)).toEqual({ prevented: true, sent: [[{ type: "artifact:file-download", path }, host]] });
  });
  it("leaves the press to the page and the browser in every other case", () => {
    for (const [href, options] of [
      ["x.zip", { attributes: {} }], ["x.zip", { able: false }], ["x.zip", { files: null }], ["x.zip", { gesture: { cancelled: true } }], ["x.zip", { gesture: { altKey: true } }],
      ["/other/x.zip", {}], ["../x.zip", {}], ["https://claude.ai" + root + "x.zip", {}], ["%zz", {}], ["blob:null/1", {}],
    ] as const) expect([href, press(href, options)]).toEqual([href, unchanged]);
  });
});

describe("Routing a link out of a mounted preview", () => {
  it.each([
    ["/reslope", "/"], ["/reslope/", "/"], ["/reslope/me", "/me"],
    ["https://hub.example/reslope/explore?ignored=yes", "/explore"],
  ])("removes the mount from %s", (href, path) => {
    expect(follow(href, mounted)).toEqual(reader(path));
  });

  it.each([
    "/me", "/reslope/api/v1/artifacts", "/reslope/me/other", "/reslope-other/me", "https://user:pass@hub.example/reslope/me",
  ])("leaves %s to the page", href => {
    expect(follow(href, mounted)).toEqual(unchanged);
  });

  const targets: [Attributes, Gesture, boolean][] = [
    [{ target: "_self" }, {}, false], [{ target: "_top" }, {}, false], [{ target: "_blank" }, {}, true],
    [{}, { ctrlKey: true }, true], [{}, { metaKey: true }, true], [{}, { shiftKey: true }, true], [{}, middle, true],
  ];
  it.each(targets)("sends a single reader request for %j with %j", (attrs, action, newTab) => {
    expect(follow(mounted + library, mounted, attrs, action)).toEqual(reader(library, newTab));
  });

  it("inherits the document's target when the collection link has none", () => {
    expect(follow(library, "", {}, {}, "_blank")).toEqual(reader(library, true));
  });

  const external: [Attributes, Gesture][] = [
    [{}, {}], [{ target: "_blank" }, {}], [{ target: "_top" }, {}], [{}, { metaKey: true }], [{}, middle],
  ];
  it.each(external)("sends the full external URL for %j with %j", (attrs, action) => {
    expect(follow(outside, mounted, attrs, action)).toEqual({
      prevented: true, sent: [[{ type: "artifact:external-navigation", url: outside }, host]],
    });
  });

  const ignore: [string, Attributes, Gesture][] = [
    [mounted + library, { download: "" }, {}], [mounted + library, {}, { altKey: true }],
    [mounted + library, {}, { cancelled: true }], [mounted + library, {}, { type: "auxclick", button: 2 }],
    ["/reslope/api/v1/auth/logout", {}, {}], ["mailto:team@example.com", {}, {}],
    ["javascript:alert(1)", {}, {}], ["https://user:pass@claude.ai/", {}, {}],
    ["https://claude.ai/", { download: "" }, {}], ["https://claude.ai/", {}, { altKey: true }],
    ["https://claude.ai/", {}, { cancelled: true }],
  ];
  it.each(ignore)("sends no message for %s with %j and %j", (href, attrs, action) => {
    expect(follow(href, mounted, attrs, action)).toEqual(unchanged);
  });

  it("leaves a download alone even if the page removes the attribute during dispatch", () => {
    const page = documentWithLink(mounted + library, mounted);
    page.enable();
    page.anchor.addEventListener("click", () => page.anchor.removeAttribute("download"));
    expect(page.click({ download: "" })).toBe(false);
    expect(page.postMessage).not.toHaveBeenCalled();
  });

  it("leaves outside links alone without a parent frame", () => {
    const page = documentWithLink("https://claude.ai/");
    page.enable();
    expect(page.click()).toBe(false);
  });

  it("waits for the host to enable navigation", () => {
    const page = documentWithLink("https://claude.ai/", mounted);
    expect(page.click()).toBe(false);
    expect(page.postMessage).not.toHaveBeenCalled();
  });
});

describe.each(["", mounted])("Opening a discussion under mount %j", mount => {
  function check(href: string, path: string) {
    const result = follow(href, mount);
    expect(result).toEqual(reader(path));
    expect(platformDestination(result.sent[0][0].path)).toBe(path);
  }

  it.each([jump, thread])("passes %s through the frame and the reader", path => {
    check(mount + path, path);
  });

  it.each(["/v/share_1", "/s/report_1?version=ver_1#comment=thread_1"])("keeps generated fields for %s", path => {
    const address = new URL(host + mount + path);
    address.searchParams.set("comments", "1");
    check(address.href, address.pathname.slice(mount.length) + address.search + address.hash);
  });
});
