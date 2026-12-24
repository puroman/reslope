import type { Connection } from "@reslope/connections";
import { session, WebContentsView, type WebPreferences } from "electron";
import type { Trouble } from "./app/calls";
import { guardContents, guardSession } from "./guard";
import { partition } from "./rules";

interface Host {
  /** Called with null when the page can be shown. */
  onTrouble(trouble: Trouble | null): void;
  /** The page is the one that people see, without a menu or a screen of the app above it. */
  inFront(): boolean;
}

/** One server in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, { onTrouble, inFront }: Host) {
  const own = session.fromPartition(partition(connection));
  guardSession(own, connection.origin);
  // Dialogs of a page would cover the whole window, and a page that loads could take the keyboard, even from behind.
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, disableDialogs: true, focusOnNavigation: false } });
  const contents = view.webContents;
  guardContents(contents, connection.origin);
  const download = (event: { preventDefault(): void }, _item: unknown, from: unknown) => {
    if (from !== contents || !inFront()) event.preventDefault();
  };
  own.on("will-download", download);
  contents.once("destroyed", () => own.off("will-download", download));
  // A page cannot stop a reload, and the question it could ask would be a dialog of its own.
  contents.on("will-prevent-unload", event => event.preventDefault());

  let trouble: Trouble | null = "loading", arrived = false;
  const set = (next: Trouble | null) => {
    if (next === trouble) return;
    trouble = next;
    onTrouble(next);
  };
  // Only after a failure. A page that is shown stays while it loads again, and one that is loading can change its address.
  contents.on("did-start-navigation", ({ isMainFrame }) => {
    if (!isMainFrame || !trouble || trouble === "loading") return;
    arrived = false;
    set("loading");
  });
  contents.on("did-navigate", () => { arrived = true; });
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    // -3 is a load that was stopped, for example because the page tried to leave.
    if (!isMainFrame || code === -3) return;
    arrived = false;
    set("down");
  });
  // Also comes for Chromium's own error page, which is no page of the server.
  contents.on("dom-ready", () => { if (arrived) set(null); });
  // The first load can also be stopped without an error, for example when the server sends the page elsewhere.
  contents.on("did-stop-loading", () => { if (trouble === "loading" && !arrived) set("down"); });
  contents.on("render-process-gone", () => set("ended"));
  // This also fails when a page tries to leave while it loads, so a failure must not end the app.
  contents.loadURL(connection.baseUrl).catch(error => console.error(error.message));
  return view;
}
