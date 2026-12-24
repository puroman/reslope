import { join } from "node:path";
import { parseArgs } from "node:util";
import { createConnections, memoryStores, type Connection } from "@reslope/connections";
import { app, BrowserWindow, session, type WebPreferences } from "electron";
import { guardContents, guardSession } from "./guard";
import { partition } from "./rules";

const isolated: WebPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };

function openServer(connection: Connection) {
  const own = session.fromPartition(partition(connection));
  guardSession(own, connection.origin);
  const window = new BrowserWindow({ width: 1280, height: 860, webPreferences: { ...isolated, session: own } });
  guardContents(window.webContents, connection.origin);
  // This also fails when a page tries to leave while it loads, so a failure must not end the app.
  window.loadURL(connection.baseUrl).catch(error => console.error(error.message));
}

async function start() {
  const { values } = parseArgs({ options: { server: { type: "string" } }, strict: false });
  await app.whenReady();
  if (typeof values.server !== "string") {
    await new BrowserWindow({ width: 640, height: 400, webPreferences: isolated }).loadFile(join(import.meta.dirname, "no-server.html"));
    return;
  }
  // The list lives in memory until the app can manage servers, and so do the sessions made from it.
  openServer(await createConnections(memoryStores()).add({ baseUrl: values.server }));
}

app.enableSandbox();
app.on("window-all-closed", () => app.quit());
start().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  app.exit(1);
});
