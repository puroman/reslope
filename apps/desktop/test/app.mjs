// Starts the built app. Links are reported to the test instead of opening the system browser, and the test can look into each view.
import { once } from "node:events";
import { app, BaseWindow, dialog, Menu, nativeTheme, shell, WebContentsView } from "electron";

// Not the theme of the computer, so that colours are the same everywhere.
nativeTheme.themeSource = process.argv.includes("--dark") ? "dark" : "light";

shell.openExternal = async address => { process.send({ opened: address }); };
dialog.showErrorBox = (title, text) => { process.send({ box: `${title} ${text}` }); };
/** Downloads are reported and then dropped, so that no window asks where to save them. */
app.on("session-created", session => session.on("will-download", (event, item) => {
  item.setSavePath("/dev/null");
  const name = item.getFilename();
  setImmediate(() => {
    process.send({ download: `${name} ${event.defaultPrevented ? "refused" : "allowed"}` });
    if (!event.defaultPrevented) item.cancel();
  });
}));
/** The sessions whose page's process has ended, and for each clearing whether that came first. */
const ended = new Set(), cleared = [];
/** One cookie arrives after the first clearing, like one that the page wrote just before its end. */
app.on("session-created", session => {
  const clear = session.clearData.bind(session);
  let late = true;
  session.clearData = async () => {
    cleared.push(ended.has(session));
    await clear();
    if (late) await session.cookies.set({ url: "http://127.0.0.1", name: "late", value: "1" });
    late = false;
  };
});
/** Electron cannot say which colour a view has, and a locked screen gives no picture of it. */
const colours = new Map(), { setBackgroundColor } = WebContentsView.prototype;
WebContentsView.prototype.setBackgroundColor = function (colour) {
  colours.set(this, colour);
  return setBackgroundColor.call(this, colour);
};
/** While pages are held, no page load of a window gets an answer. */
let holding = false;
app.on("session-created", ({ webRequest }) => {
  const set = webRequest.onBeforeRequest.bind(webRequest);
  webRequest.onBeforeRequest = listener => set((details, done) => { if (!holding || details.resourceType !== "mainFrame") listener(details, done); });
});
/** The app's own view first, then the servers in the order in which they were opened. */
const views = [], sessions = [];
app.on("web-contents-created", (_event, contents) => {
  const view = views.push(contents) - 1;
  sessions.push(contents.session);
  contents.on("render-process-gone", () => ended.add(sessions[view]));
  if (view) contents.on("did-navigate", (_event, address) => process.send({ load: address }));
  contents.on("before-mouse-event", (_event, { type, x, y, button }) => process.send({ note: `view ${view} ${type} ${button} ${x},${y}` }));
});

/** Changes how the shell's next page load in a view is done. */
function nextLoad(view, change) {
  const contents = views[view], { loadURL } = contents;
  contents.loadURL = (address, options) => {
    contents.loadURL = loadURL;
    return change((other = options) => contents.loadURL(address, other));
  };
}

const actions = {
  /** Clicks a point of a view with the mouse. */
  async click(view, x, y) {
    for (const type of ["mousePressed", "mouseReleased"]) await actions.mouse(view, type, x, y);
  },
  async mouse(view, type, x, y) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    await input.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  },
  /** Presses Enter as a person does, which also presses the button that has the focus. */
  async enter(view) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    for (const type of ["keyDown", "keyUp"]) {
      await input.sendCommand("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) });
    }
  },
  /** Chooses an item of the menu bar. */
  menu: (menu, label) => Menu.getApplicationMenu().items.find(item => item.label === menu).submenu.items.find(item => item.label === label).click(),
  quit: () => app.quit(),
  theme: source => { nativeTheme.themeSource = source; },
  background: () => BaseWindow.getAllWindows()[0].getBackgroundColor(),
  colour: view => colours.get(BaseWindow.getAllWindows()[0].contentView.children.find(child => child.webContents === views[view])),
  key: (view, keyCode, modifiers) => views[view].sendInputEvent({ type: "keyDown", keyCode, modifiers }),
  // In the frame, because the same call on the view waits for a page that is loading, and a navigation that was stopped can look like that forever.
  run: (view, script) => views[view].mainFrame.executeJavaScript(script),
  /** The page of an upload inside the interface. */
  runInUpload: (view, script) => views[view].mainFrame.framesInSubtree.find(frame => frame.url.includes("/api/preview/")).executeJavaScript(script),
  /** Takes away the app's own answer to the next page load, so that the load reaches the server. */
  loseAnswer: view => nextLoad(view, load => {
    const going = load();
    sessions[view].protocol.unhandle("http");
    return going;
  }),
  /** The next page load of the shell comes without its one-time value. */
  losePass: view => nextLoad(view, load => load({})),
  hold: on => { holding = on; },
  /** Whether the app stands between this view's session and its server. */
  answering: view => sessions[view].protocol.isProtocolHandled("http"),
  stop: view => views[view].stop(),
  close: view => views[view].close(),
  address: view => views[view].getURL(),
  preload: view => views[view]._getPreloadScript()?.filePath ?? null,
  /** Sends the app's own view the message that the main process sends when something changed. */
  sendState: state => views[0].send("state", state),
  async crash(view) {
    const gone = once(views[view], "render-process-gone");
    process.kill(views[view].getOSProcessId(), "SIGKILL");
    await gone;
  },
  reload: view => views[view].reload(),
  loading: view => views[view].isLoading(),
  enabled: () => BaseWindow.getAllWindows()[0].isEnabled(),
  size: (width, height) => BaseWindow.getAllWindows()[0].setSize(width, height),
  minimize: () => BaseWindow.getAllWindows()[0].minimize(),
  restore: () => BaseWindow.getAllWindows()[0].restore(),
  minimized: () => BaseWindow.getAllWindows()[0].isMinimized(),
  cookies: async view => (await sessions[view].cookies.get({})).length,
  cleared: () => cleared,
  closed: view => views[view].isDestroyed(),
  /** The views from back to front, without hidden ones. */
  order: () => BaseWindow.getAllWindows()[0].contentView.children.filter(view => view.getVisible()).map(view => views.indexOf(view.webContents)),
};
process.on("message", async ([id, action, ...values]) => {
  try { process.send({ id, result: await actions[action](...values) }); } catch (error) { process.send({ id, error: String(error) }); }
});
await import("../dist/main.js");
