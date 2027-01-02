import { setTimeout as pause } from "node:timers/promises";
import type { BaseWindow, WebContentsView } from "electron";
import type { State } from "./app/calls";
import type { ServerView } from "./server-view";

/** Where the first of the round buttons of macOS stands, so that all three are in the middle of the strip. */
export const lights = { x: 14, y: 16 };
/** Shows or hides them. When they come back, macOS puts them where a window with a title bar has them. */
export function showLights(window: Pick<BaseWindow, "setWindowButtonVisibility" | "setWindowButtonPosition">, on: boolean) {
  window.setWindowButtonVisibility(on);
  if (on) window.setWindowButtonPosition(lights);
}

/** The height of the app's strip, also as the first row over the sidebar. The strip in app.css has the same. */
export const strip = 44;
/**
 * How the page on the screen and the app's own view share the window.
 * `below`: the page begins under the strip, as an artifact does. `full`: an artifact has the window for itself.
 * `open` and `closed`: the page of the library has the whole window, and the strip lies on its sidebar, or at the start of its bar.
 */
export type Form = "below" | "full" | "open" | "closed";
export interface Size { width: number; height: number }

interface Host {
  window: BaseWindow;
  own: { view: WebContentsView; paint(state: State, patience: number): Promise<Size | null> };
  /** The page of the server on the screen, also behind a screen of the app. */
  page(): ServerView | undefined;
  /** The view that people use now. */
  front(): WebContentsView;
  views(): Iterable<WebContentsView>;
  state(): Promise<State>;
  /** A page stands in its place for the first time, so it can come to the front. */
  ready(): void;
  /** An artifact has the window for itself, or not any more. */
  alone?(on: boolean): void;
  /** The height of the window's first row, which grows with the page of the library. */
  bar?(height: number): void;
  /** On macOS the page is see-through where its sidebar is, so the strip cannot change behind it. It stays in front and has its rows only while the sidebar is open. */
  clear?: boolean;
}

/**
 * Two processes draw the window, and nothing makes them draw at the same moment. So each change of the form happens behind something that is
 * finished: the page goes above the strip, the strip takes its new form there, and only then what is new comes to the front. With `clear` a press on the sidebar button goes another way.
 */
export function createStage({ window, own, page, front, views, state, ready, alone, bar, clear }: Host, first: Form) {
  let form = first, low = form === "below", raised = false, slide: State["slide"], size: Size | null = null, isAlone = false, row = strip;
  /** A question to a page that another one takes the place of never gets an answer, and the window must not wait for that. */
  const soon = <T,>(answer: Promise<T>) => Promise.race([answer, pause(1000, undefined)]);
  const rail = () => form === "open" || form === "closed" ? form : undefined;
  const zoomOf = (at = page()) => at?.view.webContents.getZoomFactor() ?? 1;

  function layout() {
    if (window.isDestroyed()) return;
    const { width, height } = window.getContentBounds(), at = front(), top = low ? strip : 0;
    // In front of the page the app's own view is only as large as what it shows, so that everything else belongs to the page.
    const small = !!rail() && at !== own.view && !raised;
    own.view.setBounds({ x: 0, y: 0, width: small && size ? Math.min(width, size.width) : width, height: small && size ? Math.min(height, size.height) : height });
    for (const view of views()) view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    const root = window.contentView, last = small && size ? own.view : at;
    if (root.children.at(-1) !== last) {
      const focused = [own.view, at].find(({ webContents }) => webContents.isFocused());
      // Adding a view again moves it to the front. The page in it goes on.
      root.addChildView(last);
      if (focused && !focused.webContents.isFocused()) focused.webContents.focus();
    }
    const now = form === "full" && at !== own.view;
    if (now !== isAlone) alone?.(isAlone = now);
    const next = Math.round(strip * (rail() && at !== own.view ? zoomOf() : 1));
    if (next !== row) bar?.(row = next);
  }

  const sizeOf = (form: Form, zoom = zoomOf()): Size => ({ width: Math.ceil((form === "open" ? 243 : clear ? 124 : 112) * zoom), height: Math.ceil((form === "open" ? 84 : strip) * zoom) });
  async function draw() {
    size = await own.paint(await state(), 300) ?? sizeOf(form);
  }

  /** What the page asks for. While it has not said it, everything stays. */
  function wish(at: ServerView): Form {
    const kind = at.sidebar.kind();
    if (kind === "library") return at.sidebar.state() ?? rail() ?? "closed";
    if (kind === "page" || at.reading()) return at.reading()?.said?.full ? "full" : "below";
    return form;
  }

  let drawer = false;
  async function settle() {
    const at = page();
    if (!at || window.isDestroyed()) return;
    const to = wish(at), zoom = zoomOf(at), place = to === "below" || to === "full" ? "below" : "top", stood = at.stands(), slides = drawer || at.sidebar.drawer();
    const covers = (to === "open" || to === "closed") && at.sidebar.dialog();
    drawer = at.sidebar.drawer();
    if (!at.sidebar.kind()) {
      if (to === form) return;
      form = to;
      low = to === "below";
      await draw();
      return layout();
    }
    if (to === form && raised === covers && stood && low === (to === "below")) {
      // Only the zoom can be another one.
      if (!await at.stand(place, zoom)) return;
      await draw();
      return layout();
    }
    if (slides && rail() && to !== form && stood && !raised) {
      // The sidebar comes over the page and goes again, and its first two rows move with it.
      form = "open";
      slide = to === "open" ? "in" : "out";
      size = sizeOf("open", zoom);
      layout();
      await own.paint(await state(), 300);
      // As long as `--duration-slow`, in which the sidebar moves.
      await pause(240);
      slide = undefined;
      form = to;
      await draw();
      return layout();
    }
    // A page that is not in its place yet is invisible, and has a background.
    if (place === "top") low = false;
    raised = true;
    form = to;
    // The artifact takes the place of the strip, which then goes behind it.
    if (to === "full") low = false;
    layout();
    await draw();
    if (window.isDestroyed()) return;
    low = to === "below";
    if (place === "below") layout();
    // Not `stood`: the page can have loaded again while the strip was drawn.
    const comes = !at.stands();
    await at.stand(place, zoom);
    raised = covers;
    layout();
    if (comes && at.stands()) ready();
  }

  // One change after the other. A page can say the next thing while the window still follows the last one.
  let changes: Promise<unknown> = Promise.resolve(), asked = false;
  const next = (change: () => Promise<unknown>) => changes = changes.then(change).catch(() => {});
  /** Follows what the page has said. */
  function follow() {
    if (asked) return changes;
    asked = true;
    return next(() => {
      asked = false;
      return settle();
    });
  }

  return {
    layout, follow,
    rail, slide: () => slide, full: () => form === "full",
    zoom: () => rail() ? zoomOf() : 1,
    /** After a screen of the app: its last picture has to go before the page is there again. */
    uncover: () => next(async () => {
      if (rail() && !window.isDestroyed()) await draw();
    }),
    /** Opens or closes the sidebar of the page. */
    toggle: (at = page()) => next(async () => {
      // The person can have gone to another server since the press, whose sidebar stays as it is.
      if (!at || at !== page()) return;
      if (!rail() || !at.stands() || front() !== at.view || await soon(at.sidebar.narrow())) return soon(at.sidebar.toggle());
      const to = form === "open" ? "closed" : "open";
      if (clear && !raised) {
        if (to === "open") {
          // The room for the rows is there before they are.
          size = sizeOf(to);
          layout();
          await soon(at.sidebar.toggle());
          if (at !== page()) return;
        }
        form = to;
        await draw();
        layout();
        if (to === "closed") await soon(at.sidebar.toggle());
        if (at !== page()) return;
        if ((at.sidebar.state() ?? form) !== form) {
          form = at.sidebar.state()!;
          await draw();
        }
        raised = at.sidebar.dialog();
        return layout();
      }
      raised = true;
      layout();
      // The rows of the server are ready under the page before its sidebar opens.
      if (to === "open") {
        form = to;
        await draw();
      }
      await soon(at.sidebar.toggle());
      if (at !== page()) return;
      form = at.sidebar.state() ?? form;
      await draw();
      raised = at.sidebar.dialog();
      layout();
    }),
    /** Another page is on the screen. */
    enter() {
      raised = !!rail();
      follow();
    },
  };
}
