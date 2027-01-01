import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { session, WebContentsView, type IpcMainEvent, type WebPreferences } from "electron";
import colors from "@reslope/ui/design/window-colors.json" with { type: "json" };
import { validArguments, type Calls, type Offer, type Show, type State } from "./calls";

const folder = join(import.meta.dirname, "app");
const address = pathToFileURL(join(folder, "index.html")).href;
const files = ["index.html", "page.js", "app.css", "tokens.css", "window.css", "InterVariable.woff2"].map(name => pathToFileURL(join(folder, name)).href);

const size = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < 100_000;

/** The app's own strip and screens. It shows only files that ship with the app, and it alone has a preload script. */
export function createAppView(isolated: WebPreferences, handlers: Calls) {
  const own = session.fromPartition("app");
  own.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !files.includes(url) && !url.startsWith("devtools:") }));
  own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  own.setPermissionCheckHandler(() => false);

  // It draws what comes next while a page still covers it, and Chromium would stop that.
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, backgroundThrottling: false, preload: join(folder, "preload.cjs") } });
  // The page below stays visible around an open menu.
  view.setBackgroundColor(colors.light.clear);
  const contents = view.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", event => event.preventDefault());

  for (const name of Object.keys(handlers) as (keyof Calls)[]) {
    // These handlers belong to this view. A call from any other view finds none.
    contents.ipc.handle(name, (event, ...values) => {
      if (event.senderFrame !== contents.mainFrame || event.senderFrame.url !== address || !validArguments(name, values)) {
        throw new Error("Refused: " + name);
      }
      return (handlers[name] as (...values: unknown[]) => unknown)(...values);
    });
  }

  return {
    view,
    /** Also brings the view back after its process has ended. */
    load: () => contents.loadURL(address),
    sendState: (state: State) => { if (!contents.isDestroyed()) contents.send("state", state); },
    /** Sends the state and resolves when it is drawn, to the size of the strip then. Null if that takes longer than `patience`. */
    paint: (state: State, patience = 2000) => new Promise<{ width: number; height: number } | null>(resolve => {
      if (contents.isDestroyed()) return resolve(null);
      const ready = (event: IpcMainEvent, number: unknown, width: unknown, height: unknown) => {
        if (event.senderFrame === contents.mainFrame && number === state.number) finish(size(width) && size(height) ? { width, height } : null);
      };
      const channel = contents.ipc;
      function finish(painted: { width: number; height: number } | null) {
        clearTimeout(timer);
        channel.off("strip-ready", ready);
        resolve(painted);
      }
      // A suspended or crashed shell must not expose another account underneath.
      const timer = setTimeout(() => finish(null), patience);
      channel.on("strip-ready", ready);
      contents.send("state", state, state.number);
    }),
    offer: (link: Offer) => contents.send("link", link),
    show: (screen: Show) => contents.send("show", screen),
  };
}
