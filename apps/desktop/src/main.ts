import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
import { generate, readLooks, updateLook, type InstanceLook } from "@reslope/client";
import type { Connection } from "@reslope/connections";
import { createRequests, RequestError } from "@reslope/connections/requests";
import { createSignIn, type Outcome, type Send } from "@reslope/connections/sign-in";
import { translatorFor } from "@reslope/contracts/i18n";
import { launchUrl, localLaunchKey } from "@reslope/contracts/launch";
import colors from "@reslope/ui/design/window-colors.json" with { type: "json" };
import { app, autoUpdater, BaseWindow, clipboard, dialog, Menu, nativeTheme, powerMonitor, screen, session, shell, type Input, type MenuItemConstructorOptions, type WebContentsView, type WebPreferences } from "electron";
import type { Leaving, Screen, State, Theme, Trouble } from "./app/calls";
import { tab, tint } from "./app/tint";
import { createAppView } from "./app/view";
import { accountsFor, linkIn, readLink, scheme, wordsAgain } from "./browser-link";
import { createCleanUp, removeLeftFolders, removeWork, type Ending } from "./clean-up";
import { createCommandLine, thisComputer } from "./command-line";
import { endPage } from "./end-page";
import { registerInterface } from "./interface";
import { createLinks, type Link } from "./links";
import { createMoves } from "./links/moves";
import { listen } from "./listener";
import { spaceOf } from "./local/space";
import { createLocal, here, keepNamesHere, partition as herePartition } from "./local";
import { nameOf } from "./names";
import { askSignIn, askVersions, fetchIn, loadUpdate, platform } from "./network";
import { read } from "./read";
import { isArtifact, mayRequest, partition, serverOf } from "./rules";
import { secretFiles } from "./secrets";
import { scripts } from "./sidebar";
import { createSpelling } from "./spelling";
import { createStage, lights, showLights, strip } from "./stage";
import { createServerView, type ServerView, type SessionState } from "./server-view";
import { checkServer, shortAddress, type Found } from "./servers/check";
import { createServers, serverTitle, type Entry } from "./servers/list";
import { createSignInFlow, type Target } from "./sign-in/flow";
import { belongsTo, readShortcut, saveShortcut } from "./shortcuts/records";
import { createShortcut as createMacShortcut } from "./shortcuts/macos";
import { createShortcut as createLinuxShortcut } from "./shortcuts/linux";
import { createShortcut as createWindowsShortcut } from "./shortcuts/windows";
import { fileStore, replaceFile } from "./store";
import { createUnread, type Answer } from "./unread";
import { createUpdates, looksByItself } from "./updates";
import { fit, readPlace, smallest, type Place } from "./window-place";

const t = translatorFor("en");
const isolated: WebPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true };
const mac = process.platform === "darwin";
const day = 86_400_000;
const releases = "https://github.com/puroman/reslope/releases";
const documentation = "https://github.com/puroman/reslope/blob/main/apps/desktop/README.md";
const isDark = (theme: Theme) => theme === "system" ? nativeTheme.shouldUseDarkColors : theme === "dark";
const palettes = new WeakMap<InstanceLook, { window: typeof colors; css: string }>();
function palette(look?: InstanceLook) {
  if (!look?.color && !look?.theme) return { window: colors, css: "" };
  let saved = palettes.get(look);
  if (!saved) {
    const generated = generate({ accent: look.color, theme: look.theme });
    saved = { window: JSON.parse(generated.files["window-colors.json"]), css: generated.colors };
    palettes.set(look, saved);
  }
  return saved;
}
const colorsOf = (theme: Theme, look?: InstanceLook) => palette(look).window[isDark(theme) ? "dark" : "light"];
/** What shows before a page has drawn anything: `--background` in tokens.css. */
const background = (theme: Theme, look?: InstanceLook) => colorsOf(theme, look).page;
/** The window itself, which is the ground of a sidebar: `--muted` there. On macOS the system draws its material above it. */
const ground = (theme: Theme, look?: InstanceLook) => colorsOf(theme, look).ground;

// macOS has its own spell checker. From the source, the app has no dictionaries.
if (!mac) app.on("session-created", createSpelling(app.isPackaged ? join(process.resourcesPath, "spelling") : undefined, app.getPath("userData"), app.getPreferredSystemLanguages()));

/** `installing` says that the quit is for an update. */
let quitting = false, installing = false;
app.on("before-quit", () => { quitting = true; });

/** What the person has said about looking for updates, if anything. */
function readOn(path: string): boolean | undefined {
  try { return JSON.parse(readFileSync(path, "utf8")).on === true; } catch { return undefined; }
}

/** The last link that the browser gave to the app before it could open one. On Linux it is among the words that the app starts with. */
let early = linkIn(process.argv), openLink = (link: string) => { early = link; };
app.on("open-url", (event, link) => {
  event.preventDefault();
  openLink(link);
});

/** Without a window this app is about to end, and a new one starts then. */
const startAgain = (link?: string) => app.relaunch({ args: wordsAgain(process.argv.slice(1), link) });

/** From the source, the second word is the app itself. */
const { values } = parseArgs({ args: process.argv.slice(app.isPackaged ? 1 : 2), options: { server: { type: "string" }, "local-parts": { type: "string" }, versions: { type: "string" } }, strict: false });

async function start() {
  // The packed app has the parts of a library inside, except on Windows, where there are none yet. From the source, only a switch says where some are.
  const parts = app.isPackaged ? process.platform !== "win32" && join(process.resourcesPath, "local") : typeof values["local-parts"] === "string" && values["local-parts"];
  // The same for the list of versions. An app that is run from its disk image or from the downloads cannot be replaced.
  const versions = app.isPackaged ? releases + "/latest/download/releases.json" : typeof values.versions === "string" && values.versions, replaceable = mac && app.isInApplicationsFolder();
  if (parts) keepNamesHere();
  await app.whenReady();
  const data = app.getPath("userData"), secrets = secretFiles(join(data, "sign-ins"));
  const cleanUp = await createCleanUp(join(data, "clean-up.json"));
  const left = (what: Ending) => cleanUp.left().filter(([, ending]) => ending === what).map(([id]) => id), removed = left("remove");
  await removeWork(data, left("sign-out"));
  const placeFile = join(data, "window.json"), before = readPlace(placeFile);
  /** The library on this computer, as one more server in the list. Its address comes with each start. */
  const hereName = mac ? t("This Mac") : t("This computer");
  const library: Connection = { id: here, label: hereName, baseUrl: "", origin: "", allowInsecureHttp: true, account: {}, createdAt: 0, updatedAt: 0 };
  const store = fileStore(join(data, "servers.json"));
  const servers = await createServers(nameOf, store, secrets, removed, parts ? { connection: library, about: t("Local library"), shown: before.here === true } : undefined);
  // Not after a damaged list, which somebody can still repair.
  if (existsSync(join(data, "servers.json"))) void servers.kept.list().then(list => removeLeftFolders(data, list.map(({ id }) => id)));
  const lookFile = join(data, "looks.json");
  const looks = readLooks(() => readFileSync(lookFile, "utf8"), await servers.connections());
  let saving = Promise.resolve();
  function saveLooks() {
    // Never keep a server that was added only for this run.
    saving = saving.then(async () => {
      const kept = await servers.kept.list();
      const entries = [...looks].filter(([url]) => kept.some(item => item.baseUrl === url));
      await replaceFile(lookFile, JSON.stringify(Object.fromEntries(entries)));
    }).catch(() => {});
  }
  const signIn = createSignIn({ connections: servers.kept, platform });
  /** What the app itself asks for an account goes through its browser session, as what its page asks does. */
  const requests = createRequests({ connections: servers.kept, network: { send: (id, url, init) => fetchIn(partition({ id }, true))(url, init) }, signIn: {
    openSession: async (id, send) => openSession({ id, baseUrl: (await servers.kept.get(id))?.baseUrl ?? "" }, send),
    signOut: signIn.signOut,
  } });
  const unread = createUnread({
    accounts: async () => {
      const list = (await servers.kept.list()).filter(({ id, account }) => account.subject && !cleanUp.get(id) && !expired.has(id));
      const signedIn = await Promise.all(list.map(({ id }) => secrets.has(id)));
      return [...hereRuns() ? [library] : [], ...list.filter((_, index) => signedIn[index])];
    },
    ask: askUnread,
    changed: () => void state().then(ownView.sendState),
  });
  const local = parts ? createLocal(parts, data, () => void hereChanged(), hereOpens) : null;
  const command = app.isPackaged ? createCommandLine(thisComputer(join(process.resourcesPath, "cli/bin", process.platform === "win32" ? "reslope.exe" : "reslope"), app.getPath("home"), data)) : undefined;
  // Elsewhere the installer does it. Not for another data folder, which is a trial, and not for an app that is soon somewhere else.
  if (replaceable && data === join(app.getPath("appData"), app.getName())) void command?.start().catch(() => {});
  const updatesFile = join(data, "updates.json");
  const updates = versions ? createUpdates({
    version: app.getVersion(), on: readOn(updatesFile) ?? looksByItself, keep: on => replaceFile(updatesFile, JSON.stringify({ on })), ask: () => askVersions(versions), load: replaceable ? () => loadUpdate(versions) : undefined,
    changed: () => void state().then(ownView.sendState),
  }) : null;
  const hereRuns = () => local?.state().is === "running", hereAnswers = () => !!local?.answers();
  if (typeof values.server === "string") await servers.addForThisRun(values.server);

  const isSignedIn = async (id: string) => !cleanUp.get(id) && !expired.has(id) && await secrets.has(id);
  /** Get and Send. It asks each server as the account that the link names, for as long as that account is signed in. */
  const asAccount = ({ baseUrl, accountId }: { baseUrl: string; accountId: string }) => async (address: string, init?: RequestInit) => {
    const place = (await places()).find(place => place.baseUrl === baseUrl && place.accountId === accountId);
    if (!place?.signedIn) throw new RequestError({ ok: false, reason: "signed-out" });
    return requests.fetchFor(place.id)(address, init);
  };
  const places = async () => Promise.all((await servers.kept.list()).flatMap((item, _, list) => item.account.subject && cleanUp.get(item.id) !== "remove" ? [{ id: item.id, baseUrl: item.baseUrl, server: item.label, title: serverTitle(item, list), accountId: item.account.subject, account: nameOf(item.account) ?? "" }] : [])
    .map(async place => ({ ...place, signedIn: await isSignedIn(place.id) })));
  const moves = local ? createMoves({ open: () => createLinks(local.folder, local.fetch, asAccount), library: local.fetch, server: asAccount, places, changed: () => {
    void tellMoves();
    void state().then(ownView.sendState);
  } }) : null;

  /** The connection whose page has asked for the window about Get and Send. */
  let movesOn = here, tellings = 0;

  const views = new Map<string, ServerView>();
  let selected = (await servers.current())?.baseUrl;
  const activeLook = () => selected ? looks.get(selected) : undefined;
  const troubles = new Map<string, Trouble>();
  /** Until when a server wants no more requests for a session, by its address. */
  const waits = new Map<string, number>();
  /** The errors that servers answered with when they could not be used, by connection. */
  const errors = new Map<string, number>();
  /** The accounts that a server did not sign in any more when the app last asked. */
  const expired = new Set<string>();
  /** On macOS the app goes on without its window, which is only hidden. Electron's isVisible() is also false for a window behind another one. */
  let hidden = false;
  /** Maximising shows a window, so it waits until there is one to show. */
  let maximize = before.maximized;
  let shown: WebContentsView | undefined, onHere = false, covered = false, covering = false, covers = 0;
  let found: Found & { signIn: boolean; look: InstanceLook } | null = null, checks = 0, signIns = 0, states = 0;
  /** The artifact of a link from the browser, while the person adds its server. */
  let wanted = "";
  let shortcutTurn = 0;
  let startingShortcut = false;
  let clearingStrip: { turn: number; previous?: WebContentsView } | undefined;
  /** Removals, sign-outs and ends of sign-ins that still go on, by connection, or by address if there is no connection yet. */
  const leaving = new Map<string, Promise<unknown>>();
  function leave<T>(key: string, work: Promise<T>) {
    leaving.set(key, Promise.allSettled([leaving.get(key), work]));
    return work;
  }

  let row = strip;
  /** The buttons of the window on Windows and Linux. They stand on whatever is there, so only their signs have a colour. */
  const buttons = (color?: string) => ({ color: colorsOf(theme).clear, symbolColor: color ? tint(color).text : colorsOf(theme, activeLook()).sign, height: row });
  let marked = "";
  function markButtons() {
    if (mac || window.isDestroyed()) return;
    const next = buttons(front() === shown ? onScreen()?.color() : undefined);
    if (marked === (marked = JSON.stringify(next))) return;
    window.setTitleBarOverlay(next);
  }
  const primary = screen.getPrimaryDisplay();
  /** What the person has chosen on the page that was last on the screen. */
  let { theme } = before;
  /** macOS draws the material of the sidebar, the menus and the questions in this theme too. Else a light page on a dark Mac has dark text on dark material. */
  const followTheme = () => { if (mac) nativeTheme.themeSource = theme; };
  followTheme();
  /** Where the window is when it is not maximised. Linux can mix the two up while it changes, so a place counts only after a rest. */
  let place = fit(before.bounds, [primary, ...screen.getAllDisplays().filter(({ id }) => id !== primary.id)].map(({ workArea }) => workArea));
  let rest: NodeJS.Timeout | undefined;
  // The library runs then, and the window waits for the person.
  const atLogin = mac && !!local && app.getLoginItemSettings().wasOpenedAtLogin && await local.exists();
  hidden = atLogin;
  const window = new BaseWindow({
    ...place, show: !atLogin,
    minWidth: smallest.width, minHeight: smallest.height, title: "Reslope", backgroundColor: ground(theme, activeLook()), titleBarStyle: "hidden",
    // The window has no bar of its own. Its buttons stand in the first 44 pixels, on the left on macOS and else where the system has them.
    ...mac ? { trafficLightPosition: lights, vibrancy: "sidebar", visualEffectState: "followWindow" } as const : { titleBarOverlay: buttons() },
  });
  const ownView = createAppView(isolated, {
    state,
    cover: async on => {
      // The strip asks again while it is painted. Only the opposite takes the place of what goes on.
      if (on !== covering) covers++;
      covering = on;
      const turn = covers;
      if (covered && !on) {
        await stage.uncover();
        if (turn !== covers) return;
      }
      covered = on;
      arrange();
      // The menu and Settings say what is new.
      if (on) void unread.look(true);
    },
    leave: async (what, goes) => {
      if (asked?.what !== what) return;
      const { go } = asked;
      asked = null;
      if (goes) go();
    },
    openLink: async (address, id) => {
      if (!id) wanted = address;
      else if (localLaunchKey(address, scheme)) await openShortcut(address, id, shortcutTurn);
      else if (await servers.open(id)) {
        await update();
        await openLinked(address, id);
      }
    },
    open: async id => {
      shortcutTurn++;
      if (await servers.open(id)) await update();
    },
    toggleSidebar: async () => {
      const page = opened();
      if (!page) return;
      // As with the button in the page: the next key is for the page.
      page.view.webContents.focus();
      await stage.toggle();
    },
    readerAct: async (act, on, x, at) => {
      const page = onScreen();
      // The page can have changed since the button was drawn.
      if (!page || page.reading()?.at !== at) return;
      // Closing leaves the keyboard on the button.
      if (on) page.view.webContents.focus();
      if (act === "back") return leavePage(page, "leave", agreed => { if (page.reading()) void page.back(agreed); });
      if (page === opened()) await page.reader.press(act, on, x / page.view.webContents.getZoomFactor(), tab(page.color()));
    },
    openMenu: async () => openMenu(),
    check: async (address, allowInsecureHttp) => {
      const turn = ++checks;
      found = null;
      const result = await checkServer(address, allowInsecureHttp, read);
      if (!("found" in result)) return result;
      const { baseUrl, name } = result.found;
      const answer = await askSignIn(baseUrl).catch(() => null);
      if (answer?.can !== "ready" && answer?.can !== "off") {
        return { problem: answer ? "old" : "unreachable", address: shortAddress(result.found), release: answer?.release };
      }
      const canSignIn = answer.can === "ready";
      if (turn === checks) found = { ...result.found, signIn: canSignIn, look: answer.look };
      return { name, signIn: canSignIn };
    },
    add: async () => {
      if (!found) throw new Error("No server was found");
      const server = found;
      found = null;
      if (localLaunchKey(wanted, scheme)) {
        if (!server.signIn) return unavailable();
        return beginSignIn({ ...server, reconnect: wanted });
      }
      if (server.signIn) return beginSignIn(server);
      const added = await servers.add(server);
      if (updateLook(looks, server.baseUrl, server.look)) saveLooks();
      await settled(added);
    },
    remove: id => {
      // Also a sign-in to it that still waits for the server.
      stopSignIn();
      return remove(id);
    },
    retry: async () => {
      const id = (await servers.current())?.id;
      // Only a start opens a session in the library.
      if (local && id === here && (!hereRuns() || troubles.get(here) === "expired")) {
        void local.start();
        return true;
      }
      const page = id && views.get(id);
      if (page) return page.retry();
      // One that has closed itself opens again.
      await update();
      return true;
    },
    showLog: async () => { if (local) shell.showItemInFolder(local.log); },
    library: async () => {
      if (!local) return null;
      const status = mac && app.getLoginItemSettings().status, login = status ? { login: status === "enabled" ? "on" : status === "requires-approval" ? "approval" : "off" } as const : {};
      if (!await local.exists()) return login;
      const home = app.getPath("home") + "/", folder = local.folder.startsWith(home) ? "~/" + local.folder.slice(home.length) : local.folder;
      return { folder, ...await spaceOf(local.folder), ...login, agents: await local.access.list().catch(() => undefined) };
    },
    restart: async () => { void local?.start(); },
    startWith: async choice => { void local?.start(choice); },
    getVersionBefore: async () => {
      const now = local?.state(), before = now?.is === "stopped" ? now.before : undefined;
      if (before !== undefined) await shell.openExternal(releases + (/^\d+\.\d+\.\d+$/.test(before) ? "/tag/v" + before : ""));
    },
    lookByItself: async on => updates?.turn(on),
    lookForUpdate: async () => { void updates?.look(); },
    getUpdate: async () => {
      const now = updates?.state();
      if (now?.is === "found" || now?.is === "failed") return shell.openExternal(`${releases}/tag/v${now.next}`);
      if (now?.is !== "ready") return;
      void askQuit(() => {
        installing = true;
        app.quit();
      });
    },
    connectAgent: async agent => local?.access.connect(agent),
    disconnectAgent: async agent => local?.access.disconnect(agent),
    copyForAgent: async agent => { if (local) clipboard.writeText(local.access.textFor(agent)); },
    showFolder: async () => { if (local) shell.showItemInFolder(local.folder); },
    // Without a library there is nothing to open for.
    openAtLogin: async on => { if (mac && (!on || await local?.exists())) app.setLoginItemSettings({ openAtLogin: on }); },
    commandLine: async () => await command?.state() ?? null,
    turnCommandLine: async on => { await command?.turn(on); },
    shareCommandLine: async () => { await command?.share(); },
    approveLogin: () => shell.openExternal("x-apple.systempreferences:com.apple.LoginItems-Settings.extension"),
    signIn: id => signInTo(id),
    addAccount: id => signInTo(id, true),
    signOut: async id => {
      stopSignIn();
      if (await endNow(id, "sign-out").noted) views.get(id)?.signedOut();
      ownView.sendState(await state());
    },
    signInAgain: () => {
      // One that still waits for the server must not end the new one.
      signIns++;
      return flow.retry();
    },
    openBrowser: async () => {
      const address = flow.browser();
      if (address) await shell.openExternal(address);
    },
    copyAddress: async () => {
      const address = flow.browser();
      if (address) clipboard.writeText(address);
      return !!address;
    },
    stopSignIn: async () => stopSignIn(),
    move: async (act, value, state, seen, counted) => {
      switch (act) {
        case "first-get":
        case "new":
        case "send":
        case "get":
        case "keep":
        case "take": return moves?.begin(act, state as Link["state"] || undefined, value || undefined, seen || undefined, counted || undefined);
        case "skip": return moves?.skip(state as Link["state"] || undefined, value || undefined, seen);
        case "mine":
        case "here": {
          const artifact = act === "mine" ? moves?.saved() : moves?.here();
          if (!artifact) return;
          await servers.open(here);
          await update();
          moves?.close();
          return openIn(here, page => page.show(artifact));
        }
        case "stop": return moves?.stop();
        case "compare": return moves?.compare();
        case "pick": return moves?.pick(value ? Number(value) : undefined);
        case "split": return moves?.split();
        case "close": return moves?.close();
        case "file": if (local) shell.showItemInFolder(join(local.folder, "links.json")); return;
        case "open": {
          const to = moves?.there();
          if (!to?.id || !await servers.open(to.id)) return;
          await update();
          await openIn(to.id, page => page.show(to.there));
        }
      }
    },
  });
  function stopSignIn() {
    signIns++;
    wanted = "";
    flow.stop();
  }
  async function signInTo(id: string, another = false) {
    // Counted first, so that a cancel stops it from the first moment.
    const turn = ++signIns, connection = (await servers.connections()).find(item => item.id === id);
    if (connection) await beginSignIn({ ...connection, name: connection.label, another }, turn);
  }

  const returned = readFileSync(join(import.meta.dirname, "app/returned.html"), "utf8");
  // Only the calls of the app's own view start it. A server's view can do no more than ask for the screen with the button.
  const flow = createSignInFlow<InstanceLook>({
    nameOf,
    signIn: { start: async options => {
      const attempt = await signIn.start(options);
      return { ...attempt, finish: async returned => heed(options.baseUrl, await attempt.finish(returned)) };
    } },
    canKeep: secrets.available,
    unsaved: store.unsaved,
    ask: async ({ baseUrl }) => secondsToWait(baseUrl) ? { can: "busy" } : askSignIn(baseUrl),
    listen: arrive => listen(returned, async address => {
      const right = await arrive(address);
      if (right) toFront();
      return right;
    }),
    openBrowser: address => void shell.openExternal(address),
    changed: () => void state().then(ownView.sendState),
    hold: ({ baseUrl }, work) => void leave(baseUrl, work),
    open: connection => openSession(connection),
    show: async (connection, look) => {
      if (look && updateLook(looks, connection.baseUrl, look)) saveLooks();
      // The sign-out can have failed to clear it. Only now is nobody writing there who would lose something.
      if (cleanUp.get(connection.id) === "sign-out") {
        await forgetWork(connection.id).catch(() => {});
        // The renderer can reuse decoded images even after the session cache was cleared.
        const contents = views.get(connection.id)?.view.webContents;
        if (contents && !contents.isDestroyed()) await endPage(contents);
      }
      // Not earlier, because a sign-in that does not work out leaves the person signed out.
      await cleanUp.done(connection.id, "sign-out", "undo");
      const page = views.get(connection.id);
      // An expired connection still owns its page. Retry keeps it only if it finished loading.
      if (page && troubles.get(connection.id) === "expired") await page.retry();
      else page?.reload();
      await settled(await servers.settle(connection));
    },
    hasEnded: async ({ id }) => {
      const result = await sessionOf(id);
      return result === "signed-out" || result === "expired";
    },
    undo: (id, added) => added ? remove(id) : endNow(id, "undo").ended,
  });

  /**
   * A working sign-in stays intact on cancel. Adding a server can use an existing
   * account. Reconnecting a shortcut requires its original account. For `another`
   * account a server that is there without any gets it, and else a new connection.
   */
  async function beginSignIn({ baseUrl, allowInsecureHttp, name, id, another, reconnect }: Found & { id?: string; another?: boolean; reconnect?: string }, turn = ++signIns) {
    // What still ends there could take the new sign-in with it.
    const there = (await servers.kept.list()).filter(item => item.baseUrl === baseUrl);
    await Promise.all([baseUrl, ...there.map(item => item.id)].map(key => leaving.get(key)));
    // A shortcut belongs to one account. A different signed-in connection on
    // the same server must not satisfy or replace the requested sign-in.
    if (reconnect) {
      const target = await readShortcut(data, reconnect);
      if (turn !== signIns || reconnect !== wanted) return;
      if (target?.server !== baseUrl) return unavailable();
      void flow.begin({ baseUrl, allowInsecureHttp, name, address: shortAddress({ baseUrl, allowInsecureHttp }), another: true,
        acceptAccount: account => belongsTo(target, { baseUrl, account }, false) });
      return;
    }
    const accounts = (await servers.keptAt(baseUrl)).filter(item => another ? !item.account.subject : !id || item.id === id), [known] = accounts;
    for (const account of accounts) {
      const session = await sessionOf(account.id);
      if (turn !== signIns) return;
      if (!session || session === "signed-out" || session === "expired") continue;
      if (session !== "ready" || troubles.has(account.id)) void views.get(account.id)?.retry();
      // An earlier sign-in that did not work out would stay on the screen.
      flow.stop();
      return settled(await servers.settle(account));
    }
    if (turn !== signIns) return;
    const target: Target = { baseUrl, allowInsecureHttp, name, address: shortAddress({ baseUrl, allowInsecureHttp }), connectionId: known?.id, expected: nameOf(known?.account), another };
    void flow.begin(target);
  }

  const secondsToWait = (baseUrl: string) => Math.max(0, Math.ceil(((waits.get(baseUrl) ?? 0) - Date.now()) / 1000));

  /** Remembers how long a busy server wants to be left alone. */
  function heed<T>(baseUrl: string, result: Outcome<T>) {
    if (!result.ok && result.reason === "busy") waits.set(baseUrl, Date.now() + result.retryAfter * 1000);
    return result;
  }

  /** Whether the server answers, and if so, which side is too old for the other. */
  async function reached({ baseUrl }: Pick<Connection, "baseUrl">): Promise<SessionState> {
    // Another program can have its address.
    if (baseUrl === library.baseUrl && !hereAnswers()) return "down";
    const result = await checkServer(baseUrl, true, read);
    if ("found" in result) return "ready";
    if (result.problem === "busy") {
      waits.set(baseUrl, Date.now() + result.retryAfter! * 1000);
      return "busy";
    }
    return result.problem === "old" ? "too-old" : result.problem === "new" ? "too-new" : { status: result.status };
  }

  async function openSession({ id, baseUrl }: Pick<Connection, "id" | "baseUrl">, send: Send = fetchIn(partition({ id }, true))) {
    const retryAfter = secondsToWait(baseUrl);
    if (retryAfter) return { ok: false, reason: "busy", retryAfter } as const;
    return heed(baseUrl, await signIn.openSession(id, send));
  }

  /** What a page of this server can count on. Null without a person. */
  async function sessionOf(id: string) {
    const result = await askSession(id);
    if (result === "expired") expired.add(id);
    else if (result === "ready") expired.delete(id);
    return result;
  }
  async function askSession(id: string): Promise<SessionState | null> {
    const connection = await servers.kept.get(id);
    if (!connection?.account.subject) return null;
    const ending = () => {
      const now = cleanUp.get(id);
      return now && (now === "undo" ? "expired" : "signed-out");
    };
    const before = ending();
    if (before) return before;
    const result = await openSession(connection);
    // The person can sign out or remove the server while it is asked.
    const after = await servers.kept.get(id) ? ending() : "signed-out";
    if (after) return after;
    if (result.ok) return "ready";
    switch (result.reason) {
      // It lacks what the app asks for, which can also be because it is newer.
      case "too-old": {
        const now = await reached(connection);
        return now === "ready" ? "too-old" : now;
      }
      case "busy": case "storage": return result.reason;
      // Not by the person, who is asked above.
      case "signed-out": case "wrong-account": return "expired";
      default: return { status: result.reason === "offline" ? result.status : undefined };
    }
  }

  /** Asks for the list behind the bell of this account, only the unread ones. That marks nothing as read. */
  async function askUnread(id: string, baseUrl: string): Promise<Answer> {
    try {
      const answer = await (id === here ? fetchIn(herePartition) : requests.fetchFor(id))(baseUrl + "/api/v1/notifications?unread=1", { signal: AbortSignal.timeout(15_000) });
      const page = answer.ok ? await answer.json() : null;
      return Array.isArray(page?.items) ? { count: page.items.length, more: !!page.nextCursor } : null;
    } catch (error) {
      const failure = error instanceof RequestError ? error.failure : null;
      if (failure?.reason === "busy") return failure;
      // The app finds out here that a sign-in has ended, also of an account that nobody opens.
      if (failure?.reason === "signed-out" || failure?.reason === "wrong-account") {
        if (await sessionOf(id) === "expired") {
          void tellMoves();
          ownView.sendState(await state());
        }
      } else {
        const answer = await reached({ baseUrl });
        if (answer === "down" || typeof answer === "object") throw error;
      }
      return null;
    }
  }

  /** A server that was away comes back by itself while somebody looks at its screen. One question at a time, because an answer can take longer than the pause. */
  async function lookForServer() {
    while (!window.isDestroyed()) {
      await new Promise(done => setTimeout(done, 10_000));
      const [id, page] = [...views].find(([, { view }]) => view === shown) ?? [];
      if (id && page && troubles.get(id) === "down" && !hidden && !window.isMinimized() && !covered && (id !== here || hereRuns())) await page.retry().catch(() => {});
    }
  }

  async function keepSignedIn() {
    for (const { id, account } of await servers.kept.list()) if (account.subject && !cleanUp.get(id)) void signIn.keepAlive(id);
  }

  function toFront() {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    appears();
    app.focus({ steal: true });
  }
  /** The window has just come up. */
  function appears() {
    if (maximize) window.maximize();
    maximize = false;
    if (hidden) front().webContents.focus();
    hidden = false;
    refreshMenu();
  }

  /** One after the other, so that a state with a higher number is never one that was read earlier. */
  let lastState: Promise<unknown> = Promise.resolve();
  function state() {
    const next = lastState.catch(() => {}).then(readState);
    lastState = next;
    return next;
  }
  function neutral(number: number): State {
    return { number, servers: [], trouble: "loading", sidebar: null, theme, signingIn: null, mac, damaged: false };
  }
  async function readState(): Promise<State> {
    const number = ++states;
    // The strip asks for its first state as soon as it loads. A different
    // account may still be selected in the saved server list at that point.
    if (startingShortcut || clearingStrip?.turn === shortcutTurn) return neutral(number);
    const entries = await servers.entries(), at = flow.server() ?? (await servers.current())?.baseUrl ?? "";
    const accounts = await Promise.all(entries.map(async entry => {
      const { id } = entry, connection = await servers.kept.get(id), person = connection?.account.subject;
      const look = looks.get(connection?.baseUrl ?? views.get(id)?.baseUrl ?? "");
      const signedIn = person ? await isSignedIn(id) : undefined;
      return { ...entry, look, signedIn, expired: signedIn === false && cleanUp.get(id) !== "sign-out", unread: signedIn || id === here ? unread.of(id) : undefined };
    }));
    const shownId = entries.find(entry => entry.current)?.id ?? "", trouble = troubleOf(shownId) ?? null, page = trouble ? undefined : views.get(shownId);
    const { slug = "", ...reading } = page?.reading() ?? {}, copies = shownId === here ? moves?.words() : undefined;
    // The page can still be on its way to its place.
    const comes = !trouble && !!page && !page.stands(), rail = !trouble || trouble === "loading" ? stage.rail() : undefined;
    return { number, servers: accounts, busyUntil: waits.get(at), trouble: comes ? "loading" : trouble, status: trouble === "down" ? errors.get(shownId) : undefined, sidebar: !comes && page?.sidebar.state() || null, rail, zoom: rail && stage.zoom(), slide: rail && stage.slide(), theme, color: page?.color(), reader: !rail && "at" in reading ? { ...reading, said: reading.said && { ...reading.said, full: stage.full() || undefined }, copies: copies && Object.hasOwn(copies, slug) ? copies[slug] : undefined } : undefined, signingIn: flow.state(), mac, damaged: store.damaged(), here: hereState(), updates: updates?.state(), move: moves?.view() ?? undefined };
  }

  /** Without the address, which no page of the app needs. */
  function hereState() {
    const now = local?.state();
    return now?.is === "running" ? { is: now.is, since: now.since } : now;
  }
  /** While the library on this computer does not run, the app's own view is above its page, which stays as it is. */
  const troubleOf = (id: string) => id === here && !hereRuns() ? "here" : troubles.get(id);
  const onScreen = () => [...views.values()].find(({ view }) => view === shown);
  /** The page that the person is in: the app has nothing to say about it, and nothing of its own above it. */
  const opened = () => covered || clearingStrip?.turn === shortcutTurn ? undefined : [...views].find(([id, { view }]) => view === shown && !troubleOf(id))?.[1];
  /** The app's own view says why there is no page to show, and waits there until a page stands in its place. */
  const front = () => {
    const page = opened();
    return page?.stands() ? page.view : ownView.view;
  };

  /** The view that had the keyboard last. */
  let inUse: WebContentsView | undefined;
  const stage = createStage({
    window, own: ownView, page: onScreen, front, state,
    views: () => [...views.values()].map(({ view }) => view),
    ready: () => {
      arrange();
      void state().then(ownView.sendState);
    },
    // Elsewhere the system has no way to hide them that leaves the window its other ways to close.
    alone: mac ? on => showLights(window, !on) : undefined,
    // The page's bar grows with it, and the buttons stay in its middle.
    bar: height => {
      row = height;
      markButtons();
    },
    clear: mac,
  }, before.rail ?? "open");

  /** Puts the current server above the app's own view, or below it while a menu or a screen is open. */
  function arrange() {
    if (window.isDestroyed()) return;
    const visible = clearingStrip?.turn === shortcutTurn ? clearingStrip.previous : shown;
    for (const { view } of views.values()) view.setVisible(view === visible);
    stage.layout();
    inUse = front();
    inUse.webContents.focus();
    markButtons();
    refreshMenu();
  }

  /** The strip and the app's own screens look like the page on the screen, and keep that while there is none. */
  function takeTheme() {
    const next = onScreen()?.sidebar.theme();
    if (!next || next === theme) return;
    theme = next;
    followTheme();
    paint();
  }
  function paint() {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(ground(theme, activeLook()));
    for (const page of views.values()) page.ground(background(theme, looks.get(page.baseUrl)));
    markButtons();
  }

  /** Only the page on the screen is asked about its sidebar and its reader, and only while there is something to see. */
  function watchPage() {
    for (const [id, { view, sidebar, reader }] of views) for (const part of [sidebar, reader]) part.watch(view === shown && ["loading", undefined].includes(troubleOf(id)));
  }

  /** The library on this computer has started, stopped or come a step further. */
  async function hereChanged() {
    if (hereRuns()) moves?.start();
    else moves?.libraryStopped();
    if (hereRuns()) {
      // The page can have found out that nothing answers, or that its session is lost.
      if (!["loading", undefined].includes(troubles.get(here))) void views.get(here)?.retry();
      if (onHere) return update();
      void unread.look(true);
    // Nobody would see it, and a mark in the Dock needs a permission. The window does not take the keyboard from another app.
    } else if (hidden && local?.state().is === "stopped" && !window.isDestroyed()) {
      await servers.open(here);
      // A screen that was left open would hide the reason.
      ownView.show(null);
      await update();
      window.showInactive();
      return appears();
    } else if (onHere) {
      watchPage();
      arrange();
    }
    ownView.sendState(await state());
  }
  /** Each start opens a session for the library's person. */
  async function hereSession() {
    const answer = hereRuns() && await fetchIn(herePartition)(library.baseUrl + "/api/v1/auth/me", {}).then(answer => answer.ok && answer.json()).catch(() => null);
    return !answer ? "down" : answer.user ? "ready" : "expired";
  }
  /** At another address the library needs a new page, which the next update opens. The guard of the old one would also stop the request that opens the session. */
  function hereOpens(address: string) {
    if (address === library.baseUrl) return;
    library.baseUrl = library.origin = address;
    const view = views.get(here)?.view;
    views.delete(here);
    troubles.delete(here);
    // Until the new page has its guard.
    session.fromPartition(herePartition).webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !hereAnswers() || !mayRequest(url, address) }));
    if (!view) return;
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    view.webContents.close();
  }

  /** Brings the views, the menu bar and the strip in line with the list. A view that stays is not touched. */
  async function update(start?: { id: string; address: string; turn: number }) {
    const current = await servers.current(), kept = !!current && !!await servers.kept.get(current.id);
    if (window.isDestroyed() || start && start.turn !== shortcutTurn) return;
    onHere = current?.id === here;
    // The window belongs to the page that asked for it.
    if (current?.id !== movesOn) moves?.close();
    if (onHere && local?.state().is === "off") void local.start();
    // Nothing waits from here until the view is in `views`. Else two updates at once would open the server twice.
    if (current && !views.has(current.id) && !(onHere && !hereRuns())) {
      const { id } = current;
      const server: ServerView = createServerView(isolated, { ...current }, id === here ? herePartition : partition(current, kept), {
        colors: () => palette(looks.get(current.baseUrl)).css,
        initialPage: start?.id === id ? start.address : undefined,
        shortcut: (input, active) => saveShortcut(input, current, id === here, data, async address => {
          const send = id === here ? fetchIn(herePartition) : requests.fetchFor(id);
          const response = await send(address, { redirect: "error", signal: AbortSignal.timeout(10_000) });
          if (!response.ok) throw new Error("Shortcut unavailable");
          return response.json();
        }, () => active() && (id === here || kept && !cleanUp.get(id)), async ({ key, title, icon }) => {
          const place = process.platform === "darwin" ? createMacShortcut : process.platform === "linux" ? createLinuxShortcut
            : process.platform === "win32" ? createWindowsShortcut : undefined;
          if (!app.isPackaged || !place) return "unsupported";
          const png = readFileSync(join(import.meta.dirname, "interface", "assets", "shortcut-" + icon + "-512.png"));
          return place({ key, title, png, executable: process.execPath, desktop: app.getPath("desktop"), data });
        }),
        inFront: () => server === opened(),
        there: () => id !== here || hereAnswers(),
        reached: () => reached(current),
        session: () => id === here ? hereSession() : sessionOf(id),
        account: async () => (await servers.kept.get(id))?.account.subject,
        signOut: () => endNow(id, "sign-out").noted,
        signIn: () => {
          if (server === opened()) ownView.show("sign-in");
        },
        askPerson: what => { if (server === opened() && id !== here) ownView.show(what === "sign-out" ? { signOut: id } : what); },
        move: artifact => {
          void askMove(id, artifact, () => server === opened());
        },
        onRead: artifact => lookAt(id, artifact),
        openHere: address => openHere(address, () => server === opened()),
        agents: id === here ? () => { if (server === opened()) ownView.show("agents"); } : undefined,
        onHome: from => {
          // At once, because after the wait the person can have pressed the next button.
          if (server !== opened() || !server.view.webContents.isFocused()) return;
          ownView.view.webContents.focus();
          ownView.show({ reader: from });
        },
        onPage: () => {
          if (views.get(id) !== server || server.view !== shown) return;
          const look = server.sidebar.lookOfServer();
          if (id !== here && look && updateLook(looks, current.baseUrl, look)) {
            if (kept) saveLooks();
            paint();
          }
          takeTheme();
          // A page that loads again gives its place to the waiting screen.
          if (front() !== inUse) arrange();
          stage.follow();
          markButtons();
          void state().then(ownView.sendState);
        },
        onStep: by => step(server, by),
        onAddress: () => { if (server.view === shown) refreshMenu(); },
        onDownload: () => { if (hidden) toFront(); },
        onTrouble: (trouble, status) => {
          if (views.get(id) !== server) return;
          if (trouble) troubles.set(id, trouble);
          else troubles.delete(id);
          if (status) errors.set(id, status);
          else errors.delete(id);
          if (server.view === shown) arrange();
          watchPage();
          // The account can be signed in again, or no more.
          void tellMoves();
          void state().then(ownView.sendState);
        },
      });
      const { view } = server;
      server.ground(background(theme, looks.get(current.baseUrl)));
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
        errors.delete(id);
        troubles.set(id, "down");
        window.contentView.removeChildView(view);
        if (shown !== view) return;
        shown = undefined;
        arrange();
        void state().then(ownView.sendState);
      });
      troubles.set(id, "loading");
      views.set(id, server);
      void tellMoves();
      window.contentView.addChildView(view, 0);
    }
    const before = shown;
    shown = current ? views.get(current.id)?.view : undefined;
    selected = current?.baseUrl;
    watchPage();
    takeTheme();
    if (before !== shown) paint();
    setMenu(await servers.entries());
    if (start?.turn === shortcutTurn) {
      startingShortcut = false;
      clearingStrip = undefined;
    }
    if (before !== shown) stage.enter();
    arrange();
    stage.follow();
    ownView.sendState(await state());
    // Also about the account that the person has just left, and may have read in.
    void unread.look(true);
  }

  /** The page of the library on this computer hears which of its artifacts are on a server. The page of a server hears it only about its own, as soon as there is a library here and while its account is signed in. */
  async function tellMoves() {
    if (!moves) return;
    const turn = ++tellings;
    views.get(here)?.tell(scripts.moves(moves.words()));
    const accounts = await hereExists() ? await places() : [];
    // Somebody can have signed out meanwhile, and a later call has said so.
    if (turn !== tellings) return;
    for (const [id, page] of views) {
      const place = accounts.find(place => place.id === id);
      if (id !== here) page.tell(scripts.moves(place?.signedIn ? moves.wordsThere(place) : null, hereName));
    }
  }
  /** The library starts with its page. A Get from the page of a server can come before that. */
  async function libraryReady() {
    if (!local) return false;
    if (["off", "stopped"].includes(local.state().is)) void local.start();
    while (local.state().is === "starting") await pause(100);
    return hereRuns();
  }
  /** The page shows this artifact, so what it says about the other side has to be true. */
  function lookAt(id: string, artifact: string) {
    if (id === here) void moves?.look(artifact);
    else if (hereRuns()) void moves?.lookThere(id, artifact);
  }
  const hereExists = async () => hereRuns() || !!await local?.exists();
  async function askMove(id: string, artifact: string, inFront: () => boolean) {
    // Only the person's visit to its page makes a library.
    if (!inFront() || id !== here && !await hereExists() || !inFront()) return;
    movesOn = id;
    if (id !== here) return moves?.showThere(id, artifact, libraryReady);
    // Without any account there is nothing to choose, so the person first adds a server.
    const any = (await places()).length;
    if (!inFront()) return;
    if (any) await moves?.show(artifact);
    else ownView.show("add-to-send");
  }

  /** Opens an artifact of a server in the list, for an account that is signed in if there is one. If the page with the link is not in front any more, nothing opens, also not in the browser. */
  async function openHere(address: string, inFront: () => boolean) {
    const all = (await servers.connections()).filter(connection => isArtifact(address, serverOf(connection)));
    const signedIn = await Promise.all(all.map(({ id }) => isSignedIn(id)));
    const found = all[signedIn.indexOf(true)] ?? all[0];
    if (!inFront()) return true;
    if (!found || !await servers.open(found.id)) return !inFront();
    await update();
    void openIn(found.id, page => page.open(address));
    return true;
  }

  /** Shows a server that was just added or signed in to. */
  async function settled({ replaced }: Awaited<ReturnType<typeof servers.settle>>) {
    const address = wanted;
    wanted = "";
    if (replaced) void leave(replaced, forget(replaced));
    if (localLaunchKey(address, scheme)) {
      const current = await servers.current();
      if (current) return openShortcut(address, current.id, shortcutTurn);
    }
    await update();
    if (address) await openLinked(address);
  }
  /** Only in the server on the screen, because the person can have gone on to another one meanwhile. */
  async function openLinked(address: string, id?: string) {
    const now = await servers.current();
    if (now && (id ?? now.id) === now.id && isArtifact(address, serverOf(now))) void openIn(now.id, page => page.open(address));
  }
  async function unavailable() {
    if (window.isDestroyed()) return;
    if (startingShortcut || clearingStrip?.turn === shortcutTurn) {
      startingShortcut = false;
      clearingStrip = undefined;
      arrange();
      ownView.sendState(await state());
    }
    if (!shown) ownView.show("servers");
    await dialog.showMessageBox(window, {
      message: t("This shortcut is unavailable."),
      detail: t("Check the original server and account or create a new shortcut."),
    });
  }

  async function openShortcut(text: string, id: string, turn: number, agreed?: ServerView): Promise<void> {
    // A server can have been added or an account switched since the offer.
    const target = await readShortcut(data, text);
    const selected = id === here ? library : (await servers.connections()).find(c => c.id === id);
    if (turn !== shortcutTurn || window.isDestroyed()) return;
    if (!target || !selected || !belongsTo(target, selected, id === here)) return unavailable();
    // Check the destination for a draft before changing accounts. A cancellation
    // keeps the current reader and the other account's draft exactly as they were.
    const existing = views.get(id);
    if (existing && existing !== agreed) {
      return askFirst("leave", [[id, existing]], () => openShortcut(text, id, turn, existing),
        () => turn !== shortcutTurn || window.isDestroyed() || views.get(id) !== existing, 2000);
    }
    if (shown) {
      // Draw the empty strip and opaque waiting screen together over the
      // outgoing reader. Hiding the reader sooner leaves the previous
      // account's controls over a blank window for a frame on Linux.
      clearingStrip = { turn, previous: shown };
      arrange();
      const painted = await ownView.paint(neutral(++states));
      if (turn !== shortcutTurn || window.isDestroyed()) return;
      if (!painted || views.get(id) !== existing) return unavailable();
      clearingStrip = { turn };
      arrange();
    }
    const current = await servers.open(id);
    if (turn !== shortcutTurn || window.isDestroyed()) return;
    if (!current || !belongsTo(target, current, id === here) || views.get(id) !== existing) return unavailable();
    const address = launchUrl({ ...target, server: current.baseUrl });
    existing?.open(address, true);
    await update({ id, address, turn });
  }

  async function takeShortcut(text: string, turn: number) {
    const target = await readShortcut(data, text);
    if (turn !== shortcutTurn || window.isDestroyed()) return;
    if (!target) return unavailable();
    // Never fall through to another account, even on the same server.
    const connection = target.server === null
      ? await hereExists() && await libraryReady() && library
      : (await servers.connections()).find(item => belongsTo(target, item, false));
    if (turn !== shortcutTurn || window.isDestroyed()) return;
    if (!connection && !target.server) return unavailable();
    // There is no draft, menu or form to interrupt on a cold start.
    if (startingShortcut && connection) return openShortcut(text, connection.id, turn);
    startingShortcut = false;
    ownView.sendState(await state());
    if (turn === shortcutTurn) ownView.offer({ address: text, server: target.server ?? library.baseUrl,
      accounts: connection ? [connection.id] : [], shortcut: true });
  }

  /** "Open in the app" on a page in the browser. It only ever shows an artifact or a question. The app's own view decides, because it knows what is on the screen. */
  async function takeLink(text: string) {
    const key = localLaunchKey(text, scheme);
    const link = readLink(text);
    if (window.isDestroyed()) return startAgain(link || key ? text : undefined);
    toFront();
    if (!key && !link) return;
    const turn = ++shortcutTurn;
    if (clearingStrip !== undefined) {
      // A new link can supersede the switch and then be cancelled.
      clearingStrip = undefined;
      await update();
      if (turn !== shortcutTurn || window.isDestroyed()) return;
    }
    if (key) return takeShortcut(text, turn);
    if (!link) return;
    startingShortcut = false;
    const accounts = accountsFor(link, await servers.connections()).map(({ id }) => id);
    // First, so that the view has all accounts of the link, and a window about Get and Send that has just opened.
    ownView.sendState(await state());
    ownView.offer({ address: link.address, server: link.server, accounts });
  }

  /** Takes a server out of the list at once, then clears all that the app stored for it. */
  function remove(id: string) {
    return leave(id, (async () => {
      if (!(await servers.connections()).some(item => item.id === id)) return;
      // First, so that the next start removes it even if the list cannot be written now.
      await cleanUp.add(id, "remove");
      // Another removal of it can have begun meanwhile.
      if (!await servers.remove(id)) return;
      const forgotten = leave(id, finish(id, "remove"));
      try { await update(); } finally { await forgotten; }
    })());
  }

  /** Ends a person's sign-in. The server stays in the list. `noted` is false without a person. From then on nothing brings the sign-in back, and `ended` comes after the server's answer. */
  function endNow(id: string, ending: "sign-out" | "undo") {
    const noted = (async () => {
      if (!(await servers.kept.get(id))?.account.subject) return false;
      await cleanUp.add(id, ending);
      void tellMoves();
      return true;
    })();
    return { noted, ended: leave(id, noted.then(async person => {
      if (!person) return;
      // Not for a sign-in that did not work out: the person is still the same, and wants the text back.
      if (ending === "sign-out") await forgetWork(id).catch(() => {});
      await finish(id, ending);
    })) };
  }

  /** Takes away what a person wrote and opened, such as comments that were not sent. How the interface looks stays if a page is there to tell the two apart. */
  async function forgetWork(id: string) {
    const stored = session.fromPartition(partition({ id }, true));
    if (!await views.get(id)?.forget()) await stored.clearStorageData({ storages: ["localstorage"] });
    stored.flushStorageData();
  }

  /** Does what the clean-up list says about a connection. Once the tokens are gone, a sign-out asks the server nothing more. */
  async function finish(id: string, ending: Ending) {
    await (ending === "remove" ? forget(id) : endSignIn(id, ending));
    if (ending !== "sign-out") await cleanUp.done(id, ending);
  }

  /** On the server, which is asked once, and here in any case, also if the keychain does not open. */
  async function endSignIn(id: string, ending: "sign-out" | "undo") {
    await requests.signOut(id);
    await secrets.remove(id);
    const stored = session.fromPartition(partition({ id }, true));
    await stored.clearStorageData({ storages: ["cookies"] });
    await stored.cookies.flushStore();
    // This account reuses its partition. Immutable icons can outlive the cookies.
    if (ending === "sign-out") await stored.clearCache();
  }

  /**
   * Stops the requests of a removed server, ends the sign-in on the server and deletes the tokens, closes the page, clears what it stored and takes the server off the list, in this order.
   * The page's process ends first, because it can go on writing after the view is closed.
   */
  async function forget(id: string) {
    const stored = session.fromPartition(partition({ id }, !!await servers.kept.get(id)));
    stored.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }));
    // A page's last request can outlive the page and its connections, and its answer could set a cookie after the clearing.
    stored.webRequest.onHeadersReceived((_details, done) => done({ cancel: true }));
    // One that has just begun would still ask where to save it.
    stored.on("will-download", event => event.preventDefault());
    const baseUrl = views.get(id)?.baseUrl ?? (await servers.kept.get(id))?.baseUrl;
    const view = views.get(id)?.view;
    views.delete(id);
    troubles.delete(id);
    if (view) {
      if (!window.isDestroyed()) window.contentView.removeChildView(view);
      await endPage(view.webContents);
    }
    await stored.closeAllConnections();
    if (await servers.kept.get(id)) await requests.signOut(id);
    view?.webContents.close();
    // What the page wrote just before its end can arrive after the first clearing.
    do await stored.clearData(); while ((await stored.cookies.get({})).length);
    await stored.cookies.flushStore();
    // Also if the keychain does not open and nobody could sign out.
    await secrets.remove(id);
    await servers.forget(id);
    if (baseUrl && !(await servers.keptAt(baseUrl)).length && looks.delete(baseUrl)) saveLooks();
  }

  function go(opening: Promise<Connection | null>) {
    if (hidden) toFront();
    void opening.then(connection => {
      if (!connection) return;
      // First, so that it cannot close a menu that is opened after the switch.
      ownView.show(null);
      return update();
    });
  }

  // Handled before the page sees the key, so a page cannot take these keys for itself.
  function shortcut(event: { preventDefault(): void }, { type, key, meta, control, alt, shift, isAutoRepeat }: Input, inOwnView = false) {
    if (type !== "keyDown" || alt || isAutoRepeat) return;
    if (key === "F6" && !meta && !control) {
      event.preventDefault();
      return nextPart(inOwnView);
    }
    if (key === "F10" && !mac && !meta && !control && !shift) {
      event.preventDefault();
      return void openMenu();
    }
    if (key === "Tab" && control && !meta) {
      event.preventDefault();
      return go(servers.openBeside(shift ? -1 : 1));
    }
    if (shift || meta !== mac || control === mac) return;
    // Not left to the page, whose sidebar the strip lies on.
    if (key === "\\" && front() === shown && onScreen()?.sidebar.state()) void stage.toggle();
    else if (/^[1-9]$/.test(key)) go(servers.openAt(Number(key)));
    else if (key === ",") ownView.show("servers");
    else return;
    event.preventDefault();
  }
  ownView.view.webContents.on("before-input-event", (event, input) => shortcut(event, input, true));

  /** The window has no bar for the menu. Its keys work as ever. */
  const openMenu = () => Menu.getApplicationMenu()?.popup({ window, x: 8, y: strip });

  /** Takes the keyboard from the page to the strip, and back. */
  function nextPart(inOwnView: boolean) {
    const own = ownView.view.webContents, page = front().webContents;
    if (inOwnView && page !== own) return page.focus();
    own.focus();
    ownView.show("next-part");
  }

  /** The question on the screen about something unfinished, and what its button does. */
  let asked: { what: Leaving["what"]; at: number; go(): void } | null = null;
  /** Every way that takes a page from the person comes through here. It goes at once if none of the pages holds something unfinished, and else when the person agrees. Not if they are `gone` when the pages have answered. */
  async function askFirst(what: Leaving["what"], pages: Iterable<[string, ServerView]>, go: (agreed: boolean) => void, gone: () => boolean, patience?: number) {
    const from = (await Promise.all([...pages].map(async ([id, page]) => await page.unfinished(patience) ? id : ""))).filter(Boolean);
    if (gone()) return;
    if (window.isDestroyed() || !from.length) return go(false);
    asked = { what, at: Date.now(), go: () => go(true) };
    if (hidden || window.isMinimized()) toFront();
    ownView.show({ what, from });
  }
  /** The ways out of a page that has not answered yet, in the order of the presses. */
  let waiting: { server: ServerView; acts: ((agreed: boolean) => void)[] } | null = null;
  /** For the page on the screen. Nothing changes for a person who has gone on meanwhile. */
  async function leavePage(server: ServerView, what: "reload" | "leave", act: (agreed: boolean) => void) {
    if (waiting?.server === server) return void waiting.acts.push(act);
    const acts = [act], mine = waiting = { server, acts };
    await askFirst(what, [["page", server]], async agreed => {
      if (agreed) await server.letGo();
      if (server === onScreen()) for (const act of acts) act(agreed);
    }, () => {
      if (waiting === mine) waiting = null;
      return window.isDestroyed() || server !== onScreen() || covered;
    });
  }
  const canStep = (server: ServerView | undefined, by: number) => !!server && (waiting?.server === server || server.canStep(by));
  function step(server: ServerView, by: number) {
    if (canStep(server, by)) void leavePage(server, "leave", () => server.step(by));
  }
  /** Opens something there, from the window about Get and Send or for a link from the browser or another server. A page that is only busy gets some time to answer, because the person did not press anything in it. */
  async function openIn(id: string, act: (server: ServerView) => void) {
    const server = views.get(id);
    if (server) await askFirst("leave", [[id, server]], () => act(server), () => server !== onScreen(), 2000);
  }
  /**
   * For a quit inside the app. One from the system, as in the Dock or at a logout, never comes here, so the app cannot hold it up.
   * A second press while the question is there quits, so that nothing can trap a person. Not in the first second, because keys repeat.
   */
  async function askQuit(go = () => app.quit()) {
    if (asked?.what === "quit") return Date.now() - asked.at > 1000 ? go() : undefined;
    await askFirst("quit", views, go, () => false);
  }

  /** The items of the menu bar that are about the page, each with what says whether there is something to do. */
  let pageItems: { id: string; can: () => boolean }[] = [];
  function refreshMenu() {
    const menu = Menu.getApplicationMenu();
    for (const { id, can } of pageItems) {
      const item = menu?.getMenuItemById(id);
      if (item) item.enabled = can();
    }
  }

  function setMenu(entries: Entry[]) {
    const open = (screen: Screen) => () => {
      if (hidden) toFront();
      ownView.show(screen);
    };
    const settings: MenuItemConstructorOptions = { label: t("Settings…"), accelerator: "CmdOrCtrl+,", registerAccelerator: false, click: open("servers") };
    /** Not while a menu or a screen of the app is above the page. "Reload page" also works while the app says what is wrong with the page. */
    pageItems = [];
    const page = (label: string, accelerator: string | undefined, act: (server: ServerView) => void, able = () => !!shown): MenuItemConstructorOptions => {
      const can = () => !hidden && able();
      pageItems.push({ id: label, can });
      return { id: label, label, accelerator, enabled: can(), click: () => {
        const server = onScreen();
        if (server && can()) act(server);
      } };
    };
    const zoom = (step: number) => ({ view: { webContents } }: ServerView) => {
      webContents.setZoomLevel(step && webContents.getZoomLevel() + step);
      stage.follow();
    };
    const can = (by: number) => () => canStep(opened(), by);
    const close: MenuItemConstructorOptions = { role: "close", label: t("Close window"), accelerator: "CmdOrCtrl+W" }, line: MenuItemConstructorOptions = { type: "separator" };
    const add: MenuItemConstructorOptions = { label: t("Add server…"), click: open("add") };
    // Without the role, with which macOS would quit past the question.
    const quit: MenuItemConstructorOptions = { label: mac ? t("Quit Reslope") : t("Quit"), accelerator: "CmdOrCtrl+Q", click: () => void askQuit() };
    const appMenu: MenuItemConstructorOptions = { role: "appMenu", submenu: [{ role: "about" }, line, settings, line, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, line, quit] };
    const beside = (label: string, accelerator: string, step: 1 | -1): MenuItemConstructorOptions => ({ label, accelerator, registerAccelerator: false, click: () => go(servers.openBeside(step)) });
    const accounts: MenuItemConstructorOptions = { label: t("Servers"), submenu: [...entries.map(({ title, current }, index): MenuItemConstructorOptions => ({
      label: title, type: "checkbox", checked: current, click: () => go(servers.openAt(index + 1)), ...(index < 9 && { accelerator: `CmdOrCtrl+${index + 1}`, registerAccelerator: false }),
    })), ...entries.length > 1 ? [line, beside(t("Next account"), "Ctrl+Tab", 1), beside(t("Previous account"), "Ctrl+Shift+Tab", -1)] : []] };
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...mac ? [appMenu] : [],
      { role: "fileMenu", submenu: mac ? [add, line, close] : [add, line, settings, line, close, quit] },
      { role: "editMenu" },
      { label: t("View"), submenu: [
        page(t("Reload page"), "CmdOrCtrl+R", server => void leavePage(server, "reload", () => server.reload()), () => !!shown && !covered),
        page(t("Back"), mac ? "Cmd+[" : "Alt+Left", server => step(server, -1), can(-1)),
        page(t("Forward"), mac ? "Cmd+]" : "Alt+Right", server => step(server, 1), can(1)),
        line,
        page(t("Open in browser"), undefined, server => {
          const address = server.address();
          if (address) void shell.openExternal(address);
          // The browser has no session in the library on this computer.
        }, () => !!opened() && !onHere && !!onScreen()?.address()),
        line,
        page(t("Actual size"), "CmdOrCtrl+0", zoom(0), () => !!opened()),
        page(t("Zoom in"), "CmdOrCtrl+Plus", zoom(0.5), () => !!opened()),
        page(t("Zoom out"), "CmdOrCtrl+-", zoom(-0.5), () => !!opened()),
        line,
        { role: "togglefullscreen" },
        page(t("Developer tools"), mac ? "Alt+Cmd+I" : "Ctrl+Shift+I", ({ view }) => view.webContents.toggleDevTools()),
      ] },
      ...entries.length ? [accounts] : [],
      // Zoom works only on macOS. Elsewhere the frame of the window has a button for it.
      mac ? { role: "windowMenu" } : { role: "windowMenu", submenu: [{ role: "minimize" }] },
      { role: "help", submenu: [{ label: t("Documentation"), click: () => { void shell.openExternal(documentation); } }] },
    ]));
  }

  // Without this view there is no strip. A new one starts without a menu or a screen. The pause keeps a view that always fails from using all the time.
  ownView.view.webContents.on("render-process-gone", (_event, { reason, exitCode }) => setTimeout(async () => {
    if (window.isDestroyed()) return;
    local?.say(`The app's own view ended (${reason}, exit code ${exitCode}) and is loaded again`);
    covered = covering = false;
    asked = null;
    moves?.close();
    wanted = "";
    flow.stop();
    await ownView.load();
    arrange();
  }, 200));
  nativeTheme.on("updated", () => {
    paint();
    onScreen()?.sidebar.look();
  });

  window.contentView.addChildView(ownView.view);
  if (!hidden) appears();
  const takePlace = () => {
    clearTimeout(rest);
    if (window.isDestroyed() || window.isMaximized() || window.isFullScreen()) return;
    const { x, y, width, height } = window.getNormalBounds();
    place = { x, y, width, height };
  };
  const changed = () => {
    clearTimeout(rest);
    rest = setTimeout(takePlace, 500);
  };
  window.on("move", changed);
  window.on("resize", changed);
  window.on("close", event => {
    // Elsewhere than on macOS this ends the app.
    if (!mac && !quitting) {
      event.preventDefault();
      return void askQuit();
    }
    takePlace();
    const last: Place = { bounds: place, maximized: maximize || window.isMaximized(), theme, ...onHere && { here: true }, ...stage.rail() && { rail: stage.rail() } };
    leave("window", replaceFile(placeFile, JSON.stringify(last))).catch(() => {});
    if (quitting) return;
    event.preventDefault();
    hidden = true;
    refreshMenu();
    if (!window.isFullScreen()) return window.hide();
    // macOS would leave an empty screen behind.
    window.once("leave-full-screen", () => { if (hidden) window.hide(); });
    window.setFullScreen(false);
  });
  window.on("resize", arrange);
  window.on("focus", () => {
    void unread.look();
    if (onHere) return void moves?.look();
    const [id, page] = [...views].find(([, { view }]) => view === shown) ?? [], artifact = page?.artifact();
    if (id && artifact) lookAt(id, artifact);
  });
  powerMonitor.on("suspend", () => unread.sleep(true));
  powerMonitor.on("resume", () => unread.sleep(false));
  // On Linux no view has the keyboard after the window was minimised.
  window.on("restore", () => front().webContents.focus());
  app.on("second-instance", (_event, words, _folder, more) => {
    const link = linkIn(words), server = (more as { server?: unknown } | undefined)?.server;
    if (link) return openLink(link);
    if (window.isDestroyed()) return startAgain();
    toFront();
    if (typeof server === "string") void servers.addForThisRun(server).then(() => { ownView.show(null); return update(); }).catch(() => {});
  });
  // A click in the Dock, or the app opened again. macOS itself brings a window back that is not hidden.
  app.on("activate", () => {
    if (window.isDestroyed()) startAgain();
    else if (hidden) toFront();
  });
  // The window is closed by now. What does not end in this time ends at the next start.
  let finished = false;
  app.on("will-quit", event => {
    if (finished) return;
    event.preventDefault();
    if (moves) void leave("moves", moves.end());
    // The library has a limit of its own.
    void Promise.all([Promise.race([Promise.all([...leaving.values(), saving]), new Promise(done => setTimeout(done, 3000))]), local?.stop()]).then(() => setImmediate(() => {
      // One step later, because Electron ignores this while it still handles a quit that a signal of the system started.
      finished = true;
      if (!installing) return app.quit();
      // This quits too, and opens the new version after it. Without a window nobody could quit any more.
      autoUpdater.once("error", () => app.quit());
      autoUpdater.quitAndInstall();
    }));
  });
  for (const [id, ending] of cleanUp.left()) void leave(id, finish(id, ending));
  setInterval(() => void keepSignedIn(), day);
  // Chromium can keep what a page stores in memory for half a minute, and a crash would take a comment with it.
  setInterval(() => { for (const { view } of views.values()) view.webContents.session.flushStorageData(); }, 5000);
  void lookForServer();
  unread.start();
  updates?.start();
  if (atLogin) void local?.start();
  // On a direct start the first page belongs to the intended account. Do not
  // load a possibly unrelated feed while finding the shortcut.
  if (early && localLaunchKey(early, scheme)) {
    startingShortcut = true;
    await Promise.all([ownView.load(), keepSignedIn()]);
  } else await Promise.all([ownView.load(), update(), keepSignedIn()]);
  openLink = link => void takeLink(link);
  if (early) openLink(early);
}

// The easy ways to read a session from outside, which none of Electron's fuses closes. Electron looks at these only after this file has run.
if (app.isPackaged && ["remote-debugging-port", "remote-debugging-pipe", "log-net-log"].some(name => app.commandLine.hasSwitch(name))) {
  console.error("Reslope does not start with remote debugging or a network log. An app from the source does.");
  app.exit(1);
// Two running apps would renew the same tokens, and the server ends a sign-in when it sees that.
// The words of the second start arrive in another order, so its server goes along by itself.
} else if (!app.requestSingleInstanceLock({ server: values.server })) app.quit();
else {
  registerInterface();
  app.enableSandbox();
  app.on("window-all-closed", () => app.quit());
  // A quit ends what still loads, and that is no failure.
  start().catch(error => { if (!quitting) failed(error); });
}

function failed(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  // The packed app has no console that somebody sees.
  if (message === "Unsupported connection list version") {
    dialog.showErrorBox(t("Reslope can’t open your list of servers"), t("A newer version of the app wrote it. Update the app, then start it again."));
  } else if (message === "Invalid server URL") {
    dialog.showErrorBox(t("Reslope can’t open this server"), t("The address after --server has to start with https://, for example https://team.example.test."));
  }
  app.exit(1);
}
