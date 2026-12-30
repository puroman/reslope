import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { session, WebContentsView, type IpcMainEvent, type WebPreferences } from "electron";
import { validArguments, type Calls, type Offer, type Show, type State } from "./calls";

const folder = join(import.meta.dirname, "app");
const address = pathToFileURL(join(folder, "index.html")).href;
const files = ["index.html", "page.js", "app.css", "tokens.css", "InterVariable.woff2"].map(name => pathToFileURL(join(folder, name)).href);

/** The app's own strip and screens. It shows only files that ship with the app, and it alone has a preload script. */
export function createAppView(isolated: WebPreferences, handlers: Calls) {
  const own = session.fromPartition("app");
  own.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !files.includes(url) && !url.startsWith("devtools:") }));
  own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  own.setPermissionCheckHandler(() => false);

  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, preload: join(folder, "preload.cjs") } });
  // The page below stays visible around an open menu.
  view.setBackgroundColor("#00000000");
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
    clearStrip: (state: State) => new Promise<boolean>(resolve => {
      if (contents.isDestroyed()) return resolve(false);
      const ready = (event: IpcMainEvent, number: unknown) => {
        if (event.senderFrame === contents.mainFrame && number === state.number) finish(true);
      };
      const channel = contents.ipc;
      function finish(painted: boolean) {
        clearTimeout(timer);
        channel.off("strip-ready", ready);
        resolve(painted);
      }
      // A suspended or crashed shell must not expose another account underneath.
      const timer = setTimeout(() => finish(false), 2000);
      channel.on("strip-ready", ready);
      contents.send("state", state, state.number);
    }),
    offer: (link: Offer) => contents.send("link", link),
    show: (screen: Show) => contents.send("show", screen),
  };
}
