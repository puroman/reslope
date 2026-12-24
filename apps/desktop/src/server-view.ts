import type { Connection } from "@reslope/connections";
import { session, WebContentsView, type WebPreferences } from "electron";
import { guardContents, guardSession } from "./guard";
import { partition } from "./rules";

/** One server in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, onReach: (reached: boolean) => void) {
  const own = session.fromPartition(partition(connection));
  guardSession(own, connection.origin);
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own } });
  const contents = view.webContents;
  guardContents(contents, connection.origin);
  contents.on("did-navigate", () => onReach(true));
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    // -3 is a load that was stopped, for example because the page tried to leave.
    if (isMainFrame && code !== -3) onReach(false);
  });
  // This also fails when a page tries to leave while it loads, so a failure must not end the app.
  contents.loadURL(connection.baseUrl).catch(error => console.error(error.message));
  return view;
}
