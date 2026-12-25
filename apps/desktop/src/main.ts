import { once } from "node:events";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { translatorFor } from "@reslope/contracts/i18n";
import { app, BaseWindow, dialog, Menu, nativeTheme, session, type Input, type MenuItemConstructorOptions, type WebContentsView, type WebPreferences } from "electron";
import type { Screen, Trouble } from "./app/calls";
import { createAppView } from "./app/view";
import { registerInterface } from "./interface";
import { read } from "./read";
import { partition } from "./rules";
import { createServerView, type ServerView } from "./server-view";
import { checkServer, type Found } from "./servers/check";
import { createServers } from "./servers/list";
import { fileStore } from "./store";

const t = translatorFor("en");
const isolated: WebPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };
const mac = process.platform === "darwin";
/** The height of the app's strip. The strip in app.css has the same. */
const strip = 36;
/** What shows before a page has drawn anything: `--background` in tokens.css. */
const background = () => nativeTheme.shouldUseDarkColors ? "#000000" : "#fcfcfc";

async function start() {
  const { values } = parseArgs({ options: { server: { type: "string" } }, strict: false });
  await app.whenReady();
  const servers = await createServers(fileStore(join(app.getPath("userData"), "servers.json")));
  if (typeof values.server === "string") await servers.addForThisRun(values.server);

  const views = new Map<string, ServerView>();
  const troubles = new Map<string, Trouble>();
  /** The ids that were in the list at the last update. */
  let listed: string[] = [];
  let shown: WebContentsView | undefined, covered = false;
  let found: Found | null = null, checks = 0;

  const window = new BaseWindow({
    width: 1280, height: 860, minWidth: 480, minHeight: 360, title: "Reslope", backgroundColor: background(),
    ...(mac && { titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 12 } }),
  });
  const ownView = createAppView(isolated, {
    state,
    cover: async on => {
      covered = on;
      arrange();
    },
    open: async id => {
      if (await servers.open(id)) await update();
    },
    check: async (address, allowInsecureHttp) => {
      const turn = ++checks;
      found = null;
      const result = await checkServer(address, allowInsecureHttp, read);
      if (!("found" in result)) return result;
      if (turn === checks) found = result.found;
      return { name: result.found.name };
    },
    add: async () => {
      if (!found) throw new Error("No server was found");
      await servers.add(found);
      found = null;
      await update();
    },
    remove: async id => {
      await servers.remove(id);
      await update();
    },
    retry: async () => {
      const id = (await servers.current())?.id;
      if (!id) return;
      views.get(id)?.reload();
      await update();
    },
  });

  async function state() {
    const entries = await servers.entries();
    return { servers: entries, trouble: troubles.get(entries.find(entry => entry.current)?.id ?? "") ?? null, mac };
  }

  /** The app's own view says why there is no page to show. */
  const front = () => {
    const page = [...views].find(([id, { view }]) => view === shown && !troubles.has(id))?.[1].view;
    return covered || !page ? ownView.view : page;
  };

  /** Puts the current server above the app's own view, or below it while a menu or a screen is open. */
  function arrange() {
    const { width, height } = window.getContentBounds();
    ownView.view.setBounds({ x: 0, y: 0, width, height });
    for (const { view } of views.values()) {
      view.setBounds({ x: 0, y: strip, width, height: Math.max(0, height - strip) });
      view.setVisible(view === shown);
    }
    // Adding a view again moves it to the front. The page in it goes on.
    if (window.contentView.children.at(-1) !== front()) window.contentView.addChildView(front());
    front().webContents.focus();
  }

  /** Brings the views, the menu bar and the strip in line with the list. A view that stays is not touched. */
  async function update() {
    const connections = await servers.connections(), current = await servers.current();
    const gone = listed.filter(id => !connections.some(connection => connection.id === id));
    listed = connections.map(connection => connection.id);
    const forgotten = gone.map(forget);
    if (current && !views.has(current.id)) {
      const { id } = current;
      const server: ServerView = createServerView(isolated, current, {
        inFront: () => server.view === front(),
        reached: async () => "found" in await checkServer(current.baseUrl, true, read),
        signIn: () => { if (server.view === front()) ownView.show("sign-in"); },
        onTrouble: trouble => {
          if (views.get(id) !== server) return;
          if (trouble) troubles.set(id, trouble);
          else troubles.delete(id);
          if (server.view === shown) arrange();
          void state().then(ownView.sendState);
        },
      });
      const { view } = server;
      view.setBackgroundColor(background());
      view.webContents.on("before-input-event", shortcut);
      // A page that loads again after a crash takes the keyboard, even from behind.
      // Linux ignores a focus change made during the event, so it comes right after.
      view.webContents.on("focus", () => setImmediate(() => {
        if (!window.isDestroyed() && view !== front()) front().webContents.focus();
      }));
      // A page can close itself. "Try again" and the next switch to this server open it again.
      view.webContents.on("destroyed", () => {
        if (window.isDestroyed() || views.get(id) !== server) return;
        views.delete(id);
        troubles.set(id, "down");
        window.contentView.removeChildView(view);
        if (shown !== view) return;
        shown = undefined;
        arrange();
        void state().then(ownView.sendState);
      });
      troubles.set(id, "loading");
      views.set(id, server);
      window.contentView.addChildView(view, 0);
    }
    shown = current ? views.get(current.id)?.view : undefined;
    // On Linux the menu bar takes space from the window, so it comes first.
    setMenu(connections.map(connection => connection.label));
    arrange();
    ownView.sendState(await state());
    await Promise.all(forgotten);
  }

  /** Ends the page of a removed server and its process first, because they can go on writing after the view is closed. Then clears what they stored. */
  async function forget(id: string) {
    const view = views.get(id)?.view;
    views.delete(id);
    troubles.delete(id);
    if (view) {
      window.contentView.removeChildView(view);
      const { webContents } = view;
      const pid = webContents.getOSProcessId();
      if (pid) {
        const ended = once(webContents, "render-process-gone");
        // Not a forced crash, because on Linux the process can take many seconds to end after one.
        try { process.kill(pid, "SIGKILL"); } catch { /* It has just ended by itself. */ }
        await ended;
      }
      webContents.close();
    }
    // What the page wrote just before its end can arrive after the first clearing.
    const stored = session.fromPartition(partition({ id }));
    do await stored.clearData(); while ((await stored.cookies.get({})).length);
  }

  function go(place: number) {
    void servers.openAt(place).then(connection => {
      if (!connection) return;
      // First, so that it cannot close a menu that is opened after the switch.
      ownView.show(null);
      return update();
    });
  }

  // Handled before the page sees the key, so a page cannot take these keys for itself.
  function shortcut(event: { preventDefault(): void }, { type, key, meta, control, alt, shift, isAutoRepeat }: Input) {
    if (type !== "keyDown" || alt || shift || isAutoRepeat || meta !== mac || control === mac) return;
    if (/^[1-9]$/.test(key)) go(Number(key));
    else if (key === ",") ownView.show("servers");
    else return;
    event.preventDefault();
  }
  ownView.view.webContents.on("before-input-event", shortcut);

  function setMenu(names: string[]) {
    const open = (screen: Screen) => () => ownView.show(screen);
    const settings: MenuItemConstructorOptions = { label: t("Settings…"), accelerator: "CmdOrCtrl+,", registerAccelerator: false, click: open("servers") };
    const page = (label: string, accelerator: string, act: (view: WebContentsView) => void): MenuItemConstructorOptions =>
      ({ label, accelerator, enabled: !!shown, click: () => { if (shown) act(shown); } });
    const zoom = (step: number) => ({ webContents }: WebContentsView) => webContents.setZoomLevel(step && webContents.getZoomLevel() + step);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      mac ? { role: "appMenu", submenu: [{ role: "about" }, { type: "separator" }, settings, { type: "separator" }, { role: "hide" },
        { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] }
        : { role: "fileMenu", submenu: [settings, { type: "separator" }, { role: "quit" }] },
      { role: "editMenu" },
      { label: t("View"), submenu: [
        page(t("Reload page"), "CmdOrCtrl+R", shownView => [...views.values()].find(({ view }) => view === shownView)?.reload()),
        { type: "separator" },
        page(t("Actual size"), "CmdOrCtrl+0", zoom(0)),
        page(t("Zoom in"), "CmdOrCtrl+Plus", zoom(0.5)),
        page(t("Zoom out"), "CmdOrCtrl+-", zoom(-0.5)),
        { type: "separator" },
        { role: "togglefullscreen" },
        page(t("Developer tools"), mac ? "Alt+Cmd+I" : "Ctrl+Shift+I", view => view.webContents.toggleDevTools()),
      ] },
      { label: t("Servers"), submenu: [
        ...names.map((label, index): MenuItemConstructorOptions => ({
          label, click: () => go(index + 1), ...(index < 9 && { accelerator: `CmdOrCtrl+${index + 1}`, registerAccelerator: false }),
        })),
        { type: "separator" },
        { label: t("Add server"), click: open("add") },
      ] },
      { role: "windowMenu" },
    ]));
  }

  // Without this view there is no strip. A new one starts without a menu or a screen. The pause keeps a view that always fails from using all the time.
  ownView.view.webContents.on("render-process-gone", () => setTimeout(async () => {
    if (window.isDestroyed()) return;
    covered = false;
    await ownView.load();
    arrange();
  }, 200));
  nativeTheme.on("updated", () => {
    window.setBackgroundColor(background());
    for (const { view } of views.values()) view.setBackgroundColor(background());
  });

  window.contentView.addChildView(ownView.view);
  window.on("resize", arrange);
  // On Linux no view has the keyboard after the window was minimised.
  window.on("restore", () => front().webContents.focus());
  await Promise.all([ownView.load(), update()]);
}

registerInterface();
app.enableSandbox();
app.on("window-all-closed", () => app.quit());
start().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  if (message === "Unsupported connection list version") {
    dialog.showErrorBox(t("Reslope can’t open your list of servers"), t("A newer version of the app wrote it. Update the app, then start it again."));
  }
  app.exit(1);
});
