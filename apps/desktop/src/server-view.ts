import type { Connection } from "@reslope/connections";
import { session, WebContentsView, type WebPreferences } from "electron";
import { guardContents, guardSession } from "./guard";
import { partition } from "./rules";

interface Host {
  onReach(reached: boolean): void;
  /** The page is the one that people see, without a menu or a screen of the app above it. */
  inFront(): boolean;
}

/** One server in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, { onReach, inFront }: Host) {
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
  contents.on("did-navigate", () => onReach(true));
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    // -3 is a load that was stopped, for example because the page tried to leave.
    if (isMainFrame && code !== -3) onReach(false);
  });
  // This also fails when a page tries to leave while it loads, so a failure must not end the app.
  contents.loadURL(connection.baseUrl).catch(error => console.error(error.message));
  return view;
}
