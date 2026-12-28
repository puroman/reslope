// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renewedAddress, topSpace } from "@reslope/contracts/preview-canvas";
import { framePage } from "@/lib/viewing/page";
import { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage, previewCanvasBootstrap } from "@/lib/preview-canvas";

const DOC = "<!doctype html><html><head><title>x</title></head><body>hi</body></html>";
const READER_ORIGIN = "https://hub.example.net";

/** The system's setting. jsdom has none. */
function systemTheme(dark: boolean) {
  const setting = Object.assign(new EventTarget(), { matches: dark });
  return { ask: (query: string) => { expect(query).toBe("(prefers-color-scheme: dark)"); return setting; }, turn(dark: boolean) { setting.matches = dark; setting.dispatchEvent(new Event("change")); } };
}

/** `alone`: with no page around it. */
function openCanvas(html = DOC, { system, forApp = false, alone = false }: { system?: ReturnType<typeof systemTheme>; forApp?: boolean; alone?: boolean } = {}) {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const frame = iframe.contentWindow!;
  const post = vi.spyOn(frame.parent, "postMessage").mockImplementation(() => {});
  if (alone) Object.defineProperty(frame, "parent", { value: frame });
  Object.assign(frame, { matchMedia: system?.ask });
  frame.document.open();
  frame.document.write(framePage(html, { root: "/api/preview/s1/", mount: "", path: "index.html", reader: READER_ORIGIN, forApp }));
  frame.document.close();
  return {
    root: frame.document.documentElement,
    post,
    receive(value: unknown, origin = READER_ORIGIN, source = frame.parent) {
      frame.dispatchEvent(new MessageEvent("message", { source, origin, data: { [ARTIFACT_CANVAS_FIELD]: value } }));
    },
    frame,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("preview canvas colour", () => {
  it("posts only a background colour, aimed at the parent origin", () => {
    const script = previewCanvasBootstrap("https://hub.example.net");
    expect(script).toContain(ARTIFACT_CANVAS_FIELD);
    expect(script).toContain("getComputedStyle");
    expect(script).toContain('"https://hub.example.net"');
    expect(script).not.toContain("innerHTML");
    expect(script).not.toContain("textContent");
    const out = framePage(DOC, { root: "/api/preview/s1/", mount: "", path: "index.html", reader: READER_ORIGIN });
    expect(out).toContain(ARTIFACT_CANVAS_FIELD);
    expect(out.indexOf(ARTIFACT_CANVAS_FIELD)).toBeLessThan(out.indexOf("</head>"));
  });

  it("accepts an opaque computed colour and drops everything else", () => {
    expect(canvasColorFromMessage("rgb(255, 255, 255)")).toBe("rgb(255, 255, 255)");
    expect(canvasColorFromMessage("rgb(12 18 32)")).toBe("rgb(12 18 32)");
    expect(canvasColorFromMessage("rgba(10, 20, 30, 0.5)")).toBe("rgba(10, 20, 30, 0.5)");
    expect(canvasColorFromMessage("#f4f1ea")).toBe("#f4f1ea");
    expect(canvasColorFromMessage("#fff")).toBe("#fff");
    expect(canvasColorFromMessage("dark")).toBeNull();
    expect(canvasColorFromMessage("light")).toBeNull();
    expect(canvasColorFromMessage("transparent")).toBeNull();
    expect(canvasColorFromMessage("rgba(0, 0, 0, 0)")).toBeNull();
    expect(canvasColorFromMessage("#0000")).toBeNull();
    expect(canvasColorFromMessage("rgb(1, 2, 300)")).toBeNull();
    expect(canvasColorFromMessage("red;background:url(https://evil)")).toBeNull();
    expect(canvasColorFromMessage("<script>")).toBeNull();
    expect(canvasColorFromMessage(12)).toBeNull();
    expect(canvasColorFromMessage("")).toBeNull();
  });

  it("applies both reader themes and reports the resulting canvas colour", () => {
    const themedDoc = DOC.replace("</head>", `<style>
      html[data-theme="light"] { background-color: rgb(255, 255, 255); }
      html[data-theme="dark"] { background-color: rgb(10, 20, 30); }
    </style></head>`);
    const { root, post, receive } = openCanvas(themedDoc);
    for (const [theme, color] of [
      ["dark", "rgb(10, 20, 30)"], ["light", "rgb(255, 255, 255)"], ["dark", "rgb(10, 20, 30)"],
    ]) {
      post.mockClear();
      receive(theme);
      expect(root.dataset.theme).toBe(theme);
      expect(post).toHaveBeenLastCalledWith({ [ARTIFACT_CANVAS_FIELD]: color }, READER_ORIGIN);
    }
  });

  it("accepts only resolved themes from the reader window and origin", () => {
    const { root, receive, frame } = openCanvas();
    receive("light");
    expect(root.dataset.theme).toBe("light");
    receive("dark", "https://another.example.net");
    receive("dark", READER_ORIGIN, frame);
    receive("system");
    receive("#101010");
    expect(root.dataset.theme).toBe("light");
  });

  it.each(["sepia", ""])("preserves an authored data-theme of %j at load", theme => {
    const { root, receive } = openCanvas(DOC.replace("<html>", `<html data-theme="${theme}">`));
    receive("dark");
    receive("light");
    expect(root.dataset.theme).toBe(theme);
  });

  it("respects an authored write of the current theme and later removal", async () => {
    const { root, receive } = openCanvas();
    receive("dark");
    expect(root.dataset.theme).toBe("dark");
    root.dataset.theme = "dark";
    await Promise.resolve(); // Allow the mutation observer to run before the next reader update.
    receive("light");
    expect(root.dataset.theme).toBe("dark");
    delete root.dataset.theme;
    receive("light");
    expect(root.dataset.theme).toBeUndefined();
  });

  it("preserves a theme written by an authored script during page startup", () => {
    const { root, receive } = openCanvas(DOC.replace("</head>",
      '<script>document.documentElement.dataset.theme = "sepia";</script></head>'));
    receive("dark");
    expect(root.dataset.theme).toBe("sepia");
  });

  // An app shows an ordinary artifact by itself, and one with shared data in a page of its own.
  describe.each([true, false])("in an app, with no page around it: %s", alone => {
    const inApp = (html: string, dark: boolean) => { const system = systemTheme(dark); return { system, ...openCanvas(html, { system, forApp: true, alone }) }; };

    it("takes light or dark from the system, also each time that changes", () => {
      for (const dark of [true, false]) {
        const { root, system } = inApp(DOC, dark), marks = () => [root.dataset.theme, root.dataset.artifactTheme], [now, other] = dark ? ["dark", "light"] : ["light", "dark"];
        expect(marks()).toEqual([now, ""]);
        system.turn(!dark);
        expect(marks()).toEqual([other, ""]);
        system.turn(dark);
        expect(marks()).toEqual([now, ""]);
      }
    });

    it.each(["light", "sepia", ""])("leaves an own data-theme of %j as it is", theme => {
      const { root, system } = inApp(DOC.replace("<html>", `<html data-theme="${theme}">`), true);
      system.turn(false);
      system.turn(true);
      expect([root.dataset.theme, root.dataset.artifactTheme]).toEqual([theme, undefined]);
    });

    it("leaves the theme to a page that sets it later, by a script or a button", async () => {
      const { root, system } = inApp(DOC.replace("</head>", '<script>document.documentElement.dataset.theme = "light";</script></head>'), true);
      system.turn(true);
      expect(root.dataset.theme).toBe("light");
      const other = inApp(DOC, true);
      other.root.dataset.theme = "dark";
      await Promise.resolve();
      other.system.turn(false);
      expect(other.root.dataset.theme).toBe("dark");
    });
  });

  it("asks the system for nothing in the web app, and sets nothing in a tab of its own", () => {
    const system = systemTheme(true), ask = vi.spyOn(system, "ask");
    const framed = openCanvas(DOC, { system });
    expect(framed.root.dataset.theme).toBeUndefined();
    framed.receive("light");
    system.turn(true);
    expect(framed.root.dataset.theme).toBe("light");
    expect(openCanvas(DOC, { system, alone: true }).root.dataset.theme).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });
});

it("takes only a height that a phone can have", () => {
  for (const pixels of [0, 47.333, 59, 200]) expect(topSpace(pixels)).toBe(pixels);
  for (const value of [NaN, Infinity, -Infinity, -0.1, 200.1, "59", null, undefined, true]) expect(topSpace(value)).toBeNull();
});

it("renews only an address that has a key", () => {
  expect(renewedAddress("https://a.example/~team/api/preview/trip~v3.b/", "https://a.example/~team/api/preview/trip~v3.a/")).toBe("https://a.example/~team/api/preview/trip~v3.b/");
  expect(renewedAddress("https://a.example/api/preview/trip~v3.b/", "https://a.example/api/preview/trip/")).toBeNull();
  expect(renewedAddress("https://a.example/api/preview/trip~" + "b".repeat(5000) + "/", "https://a.example/api/preview/trip~v3.a/")).toBeNull();
});
