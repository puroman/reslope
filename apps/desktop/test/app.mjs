// Starts the built app. Links are reported to the test instead of opening the system browser, and the test can look into each view.
import { once } from "node:events";
import { existsSync, promises, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { app, autoUpdater, BaseWindow, clipboard, dialog, Menu, nativeImage, nativeTheme, safeStorage, screen, session, shell, WebContentsView } from "electron";

// macOS then never brings this app in front of what the person at this computer does, also when Electron itself asks for it with a new window. Only mac/window.mts wants that.
if (!process.argv.includes("--in-front")) app.setActivationPolicy?.("prohibited");
// On macOS the app sets themeSource even for "system". Keep the simulated system
// appearance separate so a change also takes effect when the app returns to it.
let systemTheme = process.argv.includes("--dark") ? "dark" : "light";
let appTheme = "system";
const setTheme = Object.getOwnPropertyDescriptor(nativeTheme, "themeSource").set;
const applyTheme = () => setTheme.call(nativeTheme, appTheme === "system" ? systemTheme : appTheme);
Object.defineProperty(nativeTheme, "themeSource", {
  get: () => appTheme,
  set(source) { appTheme = source; applyTheme(); },
});
applyTheme();

shell.openExternal = async address => { process.send({ opened: address }); };
shell.showItemInFolder = path => { process.send({ shown: path }); };
// No test writes the clipboard of the person at this computer: not the app, and not a page, which reports through its console.
clipboard.writeText = text => { process.send({ copied: text }); };
const copies = "Copied in a test: ";
const keepClipboard = `(() => {
  const report = text => { console.debug(${JSON.stringify(copies)} + text); return true; };
  if (navigator.clipboard) Object.assign(navigator.clipboard, { writeText: async text => { report(text); }, write: async () => { report("data"); } });
  const run = document.execCommand;
  document.execCommand = function (command, ...more) { return /^(copy|cut)$/i.test(command) ? report(String(getSelection())) : run.call(this, command, ...more); };
})()`;
app.on("web-contents-created", (_event, contents) => {
  // A page copies only after a press, so this comes in time.
  for (const loaded of ["dom-ready", "did-frame-finish-load"]) contents.on(loaded, () => {
    for (const frame of contents.mainFrame.framesInSubtree) frame.executeJavaScript(keepClipboard).catch(() => {});
  });
  contents.on("console-message", ({ message }) => { if (message.startsWith(copies)) process.send({ copied: message.slice(copies.length) }); });
});
const focus = app.focus.bind(app);
app.focus = options => {
  note("to the front");
  if (process.argv.includes("--in-front")) focus(options);
};
app.relaunch = ({ args }) => note("starts again", { args });
const { show } = BaseWindow.prototype;
BaseWindow.prototype.show = function () {
  note("takes the keyboard");
  show.call(this);
};
/** What opens at login is a setting of the person at this computer, so this stands in for it. macOS wants an approval first with `--wants-approval`, and does nothing with `--refuses-login`. */
let login = "not-registered";
app.getLoginItemSettings = () => ({ status: login, openAtLogin: login === "enabled", wasOpenedAtLogin: process.argv.includes("--at-login") });
app.setLoginItemSettings = ({ openAtLogin }) => { login = !openAtLogin ? "not-registered" : process.argv.includes("--wants-approval") ? "requires-approval" : process.argv.includes("--refuses-login") ? login : "enabled"; };
/** macOS replaces only an app that a developer has signed, so nothing is downloaded or installed here. The test says what comes of it with the action "updater". */
app.isInApplicationsFolder = () => !process.argv.includes("--from-downloads");
autoUpdater.setFeedURL = options => note("list", { options });
autoUpdater.checkForUpdates = () => note("downloads");
autoUpdater.quitAndInstall = () => {
  process.send({ installs: BaseWindow.getAllWindows().length });
  app.quit();
};
/** With this, a start of the library counts as slow after a second, and not after half a minute. */
if (process.argv.includes("--soon-slow")) {
  const { setTimeout } = globalThis;
  globalThis.setTimeout = (done, ms, ...values) => setTimeout(done, ms === 30_000 ? 1000 : ms, ...values);
}
/** The free space of the disk is another one at each look, as it can be on a busy computer. */
let looks = 0;
promises.statfs = async () => ({ bavail: 90 - looks++ % 80, bsize: 1e9 });
/** With this, a look into the folder of the library takes a while. */
let slowLooks = false;
const { readdir } = promises;
promises.readdir = async (folder, ...more) => {
  if (slowLooks && String(folder).endsWith("library")) await new Promise(done => setTimeout(done, 1500));
  return readdir(folder, ...more);
};
syncBuiltinESMExports();
/** When some things happened, for tests about their order. */
const steps = [], note = (step, more) => steps.push({ step, at: Date.now(), ...more });
/** The keychain of the person at this computer is never used. Linux has a password store for tests, and elsewhere this key takes its place. */
if (process.platform === "linux") safeStorage.setUsePlainTextEncryption(!process.argv.includes("--no-keychain"));
else {
  const key = Buffer.alloc(32, 7);
  safeStorage.isEncryptionAvailable = () => !process.argv.includes("--no-keychain");
  safeStorage.encryptString = text => {
    const start = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, start);
    const body = Buffer.concat([cipher.update(text), cipher.final()]);
    return Buffer.concat([start, cipher.getAuthTag(), body]);
  };
  safeStorage.decryptString = file => {
    const cipher = createDecipheriv("aes-256-gcm", key, file.subarray(0, 12)).setAuthTag(file.subarray(12, 28));
    return Buffer.concat([cipher.update(file.subarray(28)), cipher.final()]).toString();
  };
}
dialog.showErrorBox = (title, text) => { process.send({ box: `${title} ${text}` }); };
/** Downloads are reported and then dropped, so that no window asks where to save them. With "--saves" they go into the folder "saved" of the profile, under the name that the window would offer. */
app.on("session-created", session => session.on("will-download", (event, item) => {
  const name = item.getFilename(), saves = process.argv.includes("--saves");
  item.setSavePath(saves ? join(app.getPath("userData"), "saved", name) : "/dev/null");
  if (saves) return;
  setImmediate(() => {
    process.send({ download: `${name} ${event.defaultPrevented ? "refused" : "allowed"}` });
    if (!event.defaultPrevented) item.cancel();
  });
}));
/** The sessions whose page's process has ended, and for each clearing whether that came first. */
const ended = new Set(), cleared = [];
let keepsWork = false;
/** One cookie arrives after the first clearing, like one that the page wrote just before its end. */
app.on("session-created", session => {
  const clear = session.clearData.bind(session), closeAll = session.closeAllConnections.bind(session);
  session.closeAllConnections = () => {
    note("begins to clear");
    return closeAll();
  };
  const clearStorage = session.clearStorageData.bind(session);
  session.clearStorageData = async options => {
    if (keepsWork && options?.storages?.includes("localstorage")) throw new Error("The storage cannot be cleared");
    return clearStorage(options);
  };
  let late = true;
  session.clearData = async () => {
    cleared.push(ended.has(session));
    const list = join(app.getPath("userData"), "servers.json");
    note("cleared", { listed: existsSync(list) ? JSON.parse(readFileSync(list, "utf8")).connections.length : 0 });
    await clear();
    if (late) await session.cookies.set({ url: "http://127.0.0.1", name: "late", value: "1" });
    late = false;
  };
});
/** What Chromium says about its dictionaries. */
const spelling = [];
app.on("session-created", session => { for (const event of ["initialized", "download-begin", "download-failure"]) session.on("spellcheck-dictionary-" + event, (_event, language) => spelling.push(event + " " + language)); });
/** Electron cannot say which colour a view has, and a locked screen gives no picture of it. */
const colours = new Map(), { setBackgroundColor } = WebContentsView.prototype;
WebContentsView.prototype.setBackgroundColor = function (colour) {
  colours.set(this, colour);
  return setBackgroundColor.call(this, colour);
};
/** While pages are held, a page load of a window waits. */
let held = null;
/** How often the app has prepared an answer, and what runs after the next one that it gives. */
let prepared = 0, afterAnswer = null, emptied = 0;
/** How often the app itself has asked what is unread, also when its guard stops the request. */
let unreadAsked = 0;
app.on("session-created", ({ webRequest, protocol }) => {
  const set = webRequest.onBeforeRequest.bind(webRequest);
  webRequest.onBeforeRequest = listener => set((details, done) => {
    if (!details.webContentsId && details.url.endsWith("/notifications?unread=1")) unreadAsked++;
    if (held && details.resourceType === "mainFrame") held.push(() => listener(details, done));
    else listener(details, done);
  });
  const handle = protocol.handle.bind(protocol);
  protocol.handle = (scheme, answer) => {
    if (scheme !== "http") return handle(scheme, answer);
    prepared++;
    handle(scheme, request => {
      const result = answer(request), next = afterAnswer;
      if (result.ok && next) next(afterAnswer = null);
      return result;
    });
  };
});
// Nobody listens any more. A message to nobody is an error, and to report that one would be the next.
for (const gone of ["disconnect", "error"]) process.once(gone, () => process.kill(process.pid, "SIGKILL"));
for (const fault of ["unhandledRejection", "uncaughtExceptionMonitor"]) process.on(fault, error => process.send({ fault: String(error?.stack ?? error) }));
/** The app's own view first, then the servers in the order in which they were opened. */
const views = [], sessions = [];
/** Everything that the main process and a page said to each other. */
const spoken = [];
/** With this, the first answer about the state arrives after the next message about it, as can happen when the page is busy. */
let late = process.argv.includes("--late-answer"), messages = 0;
/** The messages about the state that the app's own view gets only after the next message about something else. */
let missed = null;
/** The number of the newest state that the app's own view has got. */
let newest = 0;
app.on("web-contents-created", (_event, contents) => {
  // Pages in a transparent window still count as visible. Nobody at this computer has to see it, except in mac/window.mts.
  if (process.platform === "darwin" && !views.length && !process.argv.includes("--in-front")) {
    const window = BaseWindow.getAllWindows()[0];
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
  }
  // In the first moment, while the app's own page still loads.
  if (process.argv.includes("--quit-at-once") && !views.length) contents.once("did-start-loading", () => app.quit());
  const { handle } = contents.ipc, { send } = contents;
  contents.ipc.handle = (name, answer) => handle.call(contents.ipc, name, async (event, ...values) => {
    const result = await answer(event, ...values);
    if (late && name === "state") {
      late = false;
      for (const sent = messages; sent === messages;) await new Promise(done => setTimeout(done, 100));
      note("late answer");
    }
    if (name === "state") newest = Math.max(newest, result.number);
    spoken.push(JSON.stringify([name, values, result]));
    return result;
  });
  contents.send = (...values) => {
    if (values[0] === "state") {
      messages++;
      newest = Math.max(newest, values[1].number);
    }
    spoken.push(JSON.stringify(values));
    if (missed && values[0] === "state") return void missed.push(values);
    send.apply(contents, values);
    const later = missed ?? [];
    missed = null;
    for (const values of later) send.apply(contents, values);
  };
  const view = views.push(contents) - 1;
  // At this point the shell has painted its neutral state. The main process
  // has yet to swap out the reader behind it.
  if (!view) contents.ipc.on("strip-ready", () => {
    // The app can have closed its window meanwhile.
    if (BaseWindow.getAllWindows().length) process.send({ shortcutViews: actions.order() });
  });
  sessions.push(contents.session);
  contents.on("render-process-gone", () => {
    ended.add(sessions[view]);
    note("page ended");
  });
  if (view) contents.on("did-navigate", (_event, address) => process.send({ load: address }));
  contents.on("before-mouse-event", (_event, { type, x, y, button }) => process.send({ note: `view ${view} ${type} ${button} ${x},${y}` }));
});

/** When the main process had a moment for something else. */
let beats = [], beat;

const actions = {
  /** Runs several actions at the same moment. Between two messages from the test, the app could finish the first. */
  together: (...calls) => { for (const [action, ...values] of calls) actions[action](...values); },
  /** Clicks a point of a view with the mouse. */
  async click(view, x, y) {
    for (const type of ["mousePressed", "mouseReleased"]) await actions.mouse(view, type, x, y);
  },
  async mouse(view, type, x, y) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    await input.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  },
  /** What the spell checker says about the word at a point, which a click with the right button asks for. */
  async spelling(view, x, y) {
    const input = views[view].debugger, asked = once(views[view], "context-menu");
    if (!input.isAttached()) input.attach();
    for (const type of ["mousePressed", "mouseReleased"]) input.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "right", clickCount: 1 }).catch(() => {});
    const [, { misspelledWord, dictionarySuggestions }] = await asked;
    return { misspelledWord, dictionarySuggestions };
  },
  /** What has happened to the dictionaries so far. */
  dictionaries: () => [...new Set(spelling)],
  /** Writes text with the keys, because the spell checker leaves other text alone. */
  write(view, text) {
    for (const keyCode of text) for (const type of ["keyDown", "char", "keyUp"]) views[view].sendInputEvent({ type, keyCode: keyCode === " " && type !== "char" ? "Space" : keyCode });
  },
  /** Presses a button at the side of the mouse, "back" or "forward". */
  side(view, button) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    // Chromium does not always answer when the page changes meanwhile.
    for (const type of ["mousePressed", "mouseReleased"]) input.sendCommand("Input.dispatchMouseEvent", { type, x: 5, y: 5, button, clickCount: 1 }).catch(() => {});
  },
  /** Presses Enter as a person does, which also presses the button that has the focus. */
  async enter(view) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    for (const type of ["keyDown", "keyUp"]) {
      await input.sendCommand("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) });
    }
  },
  /** Presses a key as a person does. `key` does not reach the artifact inside a page. */
  async type(view, key, code) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    for (const type of ["rawKeyDown", "keyUp"]) await input.sendCommand("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
  },
  /** From now on the main process writes down the time, until `beats` takes it. */
  beat() {
    beats = [];
    beat = setInterval(() => beats.push(Date.now()), 10);
  },
  beats() {
    clearInterval(beat);
    return beats;
  },
  /** Gives this view the keyboard just when the app tells its own view that nothing is open any more, as the next press on the strip can. */
  focusOnceClosed(view) {
    const [own] = views, { send } = own;
    own.send = (...what) => {
      send.apply(own, what);
      if (what[0] !== "state" || what[1].reader?.said?.open !== null) return;
      own.send = send;
      views[view].focus();
    };
  },
  hasKeyboard: view => views[view].isFocused(),
  /** Asks the app's own view for a screen, as the app does it. */
  show: screen => views[0].send("show", screen),
  /** The question about a link from the browser, without the link. */
  offer: link => views[0].send("link", link),
  /** macOS gives the app a link from the browser. */
  link: address => app.emit("open-url", { preventDefault() {} }, address),
  /** Chooses an item of the menu bar. */
  menu: (menu, label) => Menu.getApplicationMenu().items.find(item => item.label === menu).submenu.items.find(item => item.label === label).click(),
  /** What each menu offers: its items with a tick, those that are off, and their keys. */
  menus: () => Object.fromEntries(Menu.getApplicationMenu().items.map(({ label, role, submenu }) => [role ?? label, submenu.items.filter(({ type }) => type !== "separator")
    .map(({ label, role, enabled, checked, accelerator }) => [label || role, enabled ? "" : "off", checked ? "ticked" : "", accelerator ?? ""].filter(Boolean).join(" "))])),
  /** Whether the app's own page and its menu bar are there. Before its load begins, a page is not loading either. */
  ready: () => !!views[0]?.getURL() && !views[0].isLoading() && actions.labels("File").includes("Add server…"),
  labels: menu => Menu.getApplicationMenu()?.items.find(item => item.label === menu)?.submenu.items.map(item => item.label) ?? [],
  quit: () => app.quit(),
  /** Quit in the menu bar, or its keys. */
  quitItem: () => Menu.getApplicationMenu().items.flatMap(({ submenu }) => submenu.items).find(({ label }) => label.startsWith("Quit")).click(),
  slowLooks: on => { slowLooks = on; },
  updater: (event, text) => {
    // As macOS's updater does, so that Electron no longer quits for this signal.
    if (event === "update-downloaded") process.on("SIGTERM", () => {});
    autoUpdater.emit(event, text && new Error(text));
  },
  /** File > Close window. On macOS the system does what the item says, so this is its method. */
  shut: () => { BaseWindow.getAllWindows()[0].close(); },
  /** From now on the window says that it fills the screen, until the app ends that. A real change would show on the screen of the person at this computer. */
  pretendFullScreen: () => {
    const window = BaseWindow.getAllWindows()[0];
    window.isFullScreen = () => true;
    window.setFullScreen = on => setTimeout(() => {
      note("full screen " + on);
      delete window.isFullScreen;
      window.emit("leave-full-screen");
    }, 300);
  },
  /** The person approves in the settings of macOS, and comes back. */
  approve: () => {
    login = "enabled";
    return views[0].mainFrame.executeJavaScript('dispatchEvent(new Event("focus"))');
  },
  /** The person takes the app out of the login items there. */
  removeLogin: () => { login = "not-registered"; },
  /** The person comes back from another program. A window on a test's screen may never get the keyboard. */
  focusWindow: () => { BaseWindow.getAllWindows()[0].emit("focus"); },
  /** A click on the app in the Dock. */
  activate: () => { app.emit("activate", {}, false); },
  theme: source => { systemTheme = source; applyTheme(); },
  background: () => BaseWindow.getAllWindows()[0].getBackgroundColor(),
  colour: view => colours.get(BaseWindow.getAllWindows()[0].contentView.children.find(child => child.webContents === views[view])),
  key: (view, keyCode, modifiers) => views[view].sendInputEvent({ type: "keyDown", keyCode, modifiers }),
  // In the frame, because the same call on the view waits for a page that is loading, and a navigation that was stopped can look like that forever.
  // A script in the empty page before the first one never gets an answer when that one comes.
  run(view, script) {
    const { mainFrame } = views[view];
    if (["", "about:blank"].includes(mainFrame.url)) throw new Error("There is no page yet");
    return mainFrame.executeJavaScript(script);
  },
  /** The page of an upload inside the interface. */
  runInUpload: (view, script) => views[view].mainFrame.framesInSubtree.find(frame => frame.url.includes("/api/preview/")).executeJavaScript(script),
  /** Takes away the app's own answer to the next page load, so that the load reaches the server. */
  loseAnswer: view => { views[view].once("will-frame-navigate", () => sessions[view].protocol.unhandle("http")); },
  /** Loads an address without a page that asks for it. */
  load: (view, address) => { views[view].loadURL(address).catch(() => {}); },
  /** Chooses "Reload page" some time after the app has answered the next page load. */
  reloadAfterAnswer: ms => { afterAnswer = () => setTimeout(actions.menu, ms, "View", "Reload page"); },
  prepared: () => prepared,
  unreadAsked: () => unreadAsked,
  /** Chooses Back and, some time later, Forward: in the menu, or with the buttons at the side of a mouse. */
  async pressBackAndForward(view, ms, mouse) {
    const press = (label, button) => mouse ? actions.side(view, button) : actions.menu("View", label);
    press("Back", "back");
    await new Promise(done => setTimeout(done, ms));
    press("Forward", "forward");
  },
  /** Goes one page back and, some time later, forward again. Past the app, as a script of a page could. By place, because Chromium passes over pages that no person has clicked in. */
  backAndForward: (view, ms) => {
    const history = views[view].navigationHistory, place = history.getActiveIndex();
    let arrived = false;
    const arrive = () => { arrived = true; }, start = ({ isMainFrame, isSameDocument }) => { if (isMainFrame && !isSameDocument) arrived = false; };
    const fail = (_event, code, _text, _address, isMainFrame) => { if (isMainFrame && code === -3 && arrived) emptied++; };
    views[view].on("did-navigate", arrive).on("did-start-navigation", start).prependListener("did-fail-load", fail);
    setTimeout(() => views[view].off("did-navigate", arrive).off("did-start-navigation", start).off("did-fail-load", fail), 200);
    history.goToIndex(place - 1);
    setTimeout(() => history.goToIndex(place), ms);
  },
  /** How many pages Chromium has left empty since the last question. */
  emptied: () => [emptied, emptied = 0][0],
  /** With "drop", the loads that waited get no answer at all. */
  hold: (on, drop) => {
    const waiting = held;
    held = on ? [] : null;
    if (!drop) waiting?.forEach(go => go());
  },
  /** Whether the app stands between this view's session and its server. */
  answering: view => sessions[view].protocol.isProtocolHandled("http"),
  stop: view => views[view].stop(),
  close: view => views[view].close(),
  address: view => views[view].getURL(),
  preload: view => views[view]._getPreloadScript()?.filePath ?? null,
  /** Sends the app's own view the message that the main process sends when something changed. It counts as the newest one, unless the test has another number for it. */
  sendState: (state, number = newest) => views[0].send("state", { ...state, number }),
  /** One that is not true any more, as when the main process is still busy with what has changed. */
  sendOldState: state => {
    actions.sendState(state);
    missed = [];
  },
  async crash(view) {
    const gone = once(views[view], "render-process-gone");
    process.kill(views[view].getOSProcessId(), "SIGKILL");
    await gone;
  },
  focus: view => views[view].focus(),
  reload: view => views[view].reload(),
  /** Runs a script at the start of each page of a view from now on. */
  async atStart(view, script) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    await input.sendCommand("Page.enable");
    await input.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: script });
  },
  loading: view => views[view].isLoading(),
  enabled: () => BaseWindow.getAllWindows()[0].isEnabled(),
  size: (width, height) => BaseWindow.getAllWindows()[0].setSize(width, height),
  move: (x, y) => BaseWindow.getAllWindows()[0].setPosition(x, y),
  /** Where the window is, where it is when it is not maximised, and the free part of its screen. */
  place: () => {
    const window = BaseWindow.getAllWindows()[0], now = window.getBounds();
    return { now, maximized: window.isMaximized(), area: screen.getDisplayMatching(now).workArea };
  },
  maximize: on => BaseWindow.getAllWindows()[0][on ? "maximize" : "unmaximize"](),
  zoomTo: (view, factor) => views[view].setZoomFactor(factor),
  zoom: view => views[view].getZoomLevel(),
  /** Whether the window is there for the person. */
  visible: () => BaseWindow.getAllWindows()[0].isVisible(),
  minimize: () => BaseWindow.getAllWindows()[0].minimize(),
  restore: () => BaseWindow.getAllWindows()[0].restore(),
  minimized: () => BaseWindow.getAllWindows()[0].isMinimized(),
  cookies: async view => (await sessions[view].cookies.get({})).length,
  cleared: () => cleared,
  /** From now on nobody can clear what the pages have stored, or can again. */
  keepWork: (on = true) => { keepsWork = on; },
  steps: () => steps,
  spoken: () => spoken.join("\n"),
  /** The names of the cookies in a view's session, and whether they outlive the app. */
  jar: async view => (await sessions[view].cookies.get({})).map(({ name, httpOnly, session }) => `${name} ${httpOnly ? "http-only" : ""} ${session ? "session" : "kept"}`),
  /** The person's session cookie gets lost, as after a long time. */
  loseCookies: view => sessions[view].clearStorageData({ storages: ["cookies"] }),
  /** The session cookie gets another value: one that the server does not know, or one of somebody else. */
  spoilCookies: async (view, url, value = "ended") => {
    const { cookies } = sessions[view], [{ name, path, expirationDate }] = (await cookies.get({ url })).filter(({ name }) => name.endsWith("reslope_session"));
    await cookies.set({ url, name, path, expirationDate, httpOnly: true, value });
  },
  /** Puts a cookie where the app sends its sign-in requests from. */
  plantCookie: url => session.fromPartition("sign-in").cookies.set({ url, name: "planted", value: "1" }),
  /** Asks the library on this computer with the browser session that belongs to it, as the app does, also while its page loads. */
  askLibrary: async url => (await session.fromPartition("persist:this-computer").fetch(url, { credentials: "include", bypassCustomProtocolHandlers: true })).json(),
  windows: () => BaseWindow.getAllWindows().length,
  closed: view => views[view].isDestroyed(),
  /** The views from back to front, without hidden ones. The app's own view counts as the one behind while it is only as large as its strip on the page. */
  order: () => {
    const { contentView } = BaseWindow.getAllWindows()[0], { width, height } = contentView.getBounds();
    // Before the first layout no view has a size, and the app's own one is in front.
    const isSmall = bounds => bounds.width > 0 && (bounds.width < width || bounds.height < height);
    const order = contentView.children.filter(view => view.webContents && view.getVisible()).map(view => ({ view: views.indexOf(view.webContents), small: isSmall(view.getBounds()) }));
    return [...order.filter(({ view, small }) => !view && small), ...order.filter(({ view, small }) => view || !small)].map(({ view }) => view);
  },
  /** The number that macOS gives the window. */
  number: () => BaseWindow.getAllWindows()[0].getMediaSourceId().split(":")[1],
  /** Whether two pictures of the window are the same where macOS has its round buttons. A picture has more points than the window on a sharp screen. */
  sameLights: (...files) => {
    const [one, other] = files.map(file => {
      const picture = nativeImage.createFromPath(file), scale = picture.getSize().width / BaseWindow.getAllWindows()[0].getBounds().width;
      return picture.crop({ x: 0, y: 0, width: Math.round(78 * scale), height: Math.round(43 * scale) }).toBitmap();
    });
    return one.length > 0 && one.equals(other);
  },
  /** Where each view is, from back to front. */
  places: () => BaseWindow.getAllWindows()[0].contentView.children.filter(view => view.webContents && view.getVisible()).map(view => ({ view: views.indexOf(view.webContents), ...view.getBounds() })),
};
process.on("message", async ([id, action, ...values]) => {
  try { process.send({ id, result: await actions[action](...values) }); } catch (error) { process.send({ id, error: String(error) }); }
});
await import("../dist/main.js");
