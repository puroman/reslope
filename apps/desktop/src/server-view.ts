import { setTimeout as pause } from "node:timers/promises";
import type { Connection } from "@reslope/connections";
import colors from "@reslope/ui/design/window-colors.json" with { type: "json" };
import { session, WebContentsView, type WebPreferences } from "electron";
import type { ReaderAct, Reading, Trouble } from "./app/calls";
import { endPage } from "./end-page";
import { fromInterface, guardContents, guardSession } from "./guard";
import { interfacePage, serveFiles } from "./interface";
import { createReader, type PageReader } from "./reader";
import { createSidebar, scripts, type PageSidebar } from "./sidebar";
import { destination, isSignOut, mayInterfaceRequest, mayOpenPage, namesAccount, readArtifact, readerSlug, serverOf, wantsSession } from "./rules";
import { forgetScript } from "./signed-out";
import { isUnfinished } from "./unfinished";
import type { Placement } from "./shortcuts/records";

interface Host {
  initialPage?: string;
  /** Colors generated locally from the last successful answer. */
  colors(): string;
  shortcut(input: unknown, active: () => boolean): Promise<Placement>;
  /** Called with null when the page can be shown. */
  onTrouble(trouble: Trouble | null, status?: number): void;
  /** The sidebar, the theme, the colour or the reader has changed. */
  onPage(): void;
  /** The page gives the keyboard back to the strip, to the button of what closed last. */
  onHome(from: ReaderAct): void;
  /** The page has another address, so there can be another way back or forward. */
  onAddress(): void;
  /** A button at the side of the mouse: back with -1 and forward with 1. */
  onStep(by: number): void;
  /** The page is the one that people see, without a menu or a screen of the app above it. */
  inFront(): boolean;
  /** The page starts a download, and the system asks in front of the window where to save it. */
  onDownload(): void;
  /** Whether the server has its address now. Only one on this computer can lose it to another program. */
  there(): boolean;
  /** Whether the server answers, and is neither too old nor too new. */
  reached(): Promise<SessionState>;
  /** Makes sure that the person of this connection is signed in. Null if it has no person. */
  session(): Promise<SessionState | null>;
  /** The id of this connection's person. */
  account(): Promise<string | undefined>;
  /** Ends the sign-in when the person signs out in the interface. Resolves once that is sure, before the server has answered, and to false if the connection has no person. */
  signOut(): Promise<boolean>;
  /** The interface asks for a sign-in, and the connection has no person. */
  signIn(): void;
  /** The person wants to go on as somebody else on this server, or to sign out. The app asks which one, or whether it is meant. */
  askPerson(what: "switch-account" | "sign-out"): void;
  /** The interface asks for the window about Get and Send of this artifact. */
  move(artifact: string): void;
  /** The interface has read this artifact for its reader. */
  onRead(artifact: string): void;
  /** A link leads to another server. False if the browser may open it instead. */
  openHere(address: string): Promise<boolean>;
  /** Shows where the app connects agents. Only the library on this computer has it. */
  agents?(): void;
}

export type SessionState = "ready" | { status?: number } | Exclude<Trouble, "loading" | "ended">;

export interface ServerView {
  baseUrl: string;
  view: WebContentsView;
  sidebar: PageSidebar;
  reader: PageReader;
  /** Undefined unless the page is one for an artifact. */
  reading(): Omit<Reading, "copies"> & { slug: string } | undefined;
  /** Tells the page where the window has put it, and how large it is drawn. Until then it is invisible. False if it knows that already. Resolves when the page has drawn it. */
  stand(place: "top" | "below", zoom: number): Promise<boolean>;
  /** Whether this document has heard that. */
  stands(): boolean;
  /** The colour behind a page that has drawn nothing yet. Beside a sidebar the window has the ground, so the page is clear there. */
  ground(color: string): void;
  /** The background of the artifact that the page shows. */
  color(): string | undefined;
  /** The artifact that the page shows. */
  artifact(): string | undefined;
  /** Opens the page again from the app's files, also after its process has ended. */
  reload(): void;
  /** Whether the page holds something that a reload or the end of the app would lose. */
  unfinished(patience?: number): Promise<boolean>;
  /** Runs a script in the page now, and in each page after it. The same one again does nothing. */
  tell(script: string): void;
  /** Opens an artifact of this server. */
  show(artifact: string): void;
  /** Opens a page of this server. */
  open(address: string, shortcut?: boolean): void;
  /** After a sign-out: takes away what the person wrote and opened. False if the page did not do it: then it has ended, because it could store the text again. */
  forget(): Promise<boolean>;
  /** Whether there is a page to go to, back with -1 and forward with 1, or one is on its way. */
  canStep(by: number): boolean;
  step(by: number): void;
  /** The person has agreed to lose what is unfinished, so the page does not ask again on its next way out. */
  letGo(): Promise<unknown>;
  /** Out of the reader, as its own way back leads. A page that does not take it, also one that hangs, makes way for the library's start page. One that holds something unfinished stays, unless the person has agreed. */
  back(agreed?: boolean): Promise<void>;
  /** Asks the server again. If it is ready, the page shows as the person left it, and loads only if there is none. False if the server is not ready. */
  retry(): Promise<boolean>;
  /** The person has signed out outside the page. */
  signedOut(): void;
  /** The address of the page, if the browser may open it. */
  address(): string | null;
}

/** How many pages all views have shown. */
let pages = 0;

/** Chromium names a page load with the place in the page, the part after "#", which no server ever gets. */
const withoutPlace = (address: string) => address.replace(/#.*$/, "");

/** The interface for one server, in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, partition: string, { onTrouble, onPage, onHome, onAddress, onStep, onDownload, inFront, there, reached, session: personsSession, account, signOut, signIn, askPerson, move, onRead, openHere, agents, initialPage, shortcut, colors: pageColors }: Host): ServerView {
  const own = session.fromPartition(partition), server = serverOf(connection);
  const scheme = server.origin.slice(0, server.origin.indexOf(":"));
  /** The one page load that the app is about to answer itself, instead of the server. */
  let prepared: { address: string } | null = null;
  guardSession(own, server, address => withoutPlace(address) === prepared?.address, account, ready, there);
  serveFiles(own, server);
  // Dialogs of a page would cover the whole window, and a page that loads could take the keyboard, even from behind.
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, disableDialogs: true, focusOnNavigation: false } });
  const contents = view.webContents;
  guardContents(contents, server, () => void signInAgain(), askPerson, move, openHere, agents, () => {
    // Read only from our bundled top frame. The navigation carries no arguments.
    const frame = contents.mainFrame;
    const active = () => !contents.isDestroyed() && frame === contents.mainFrame && inFront() && there();
    void frame.executeJavaScript("window.reslopeShortcut?.take()").then(async intent => {
      if (!intent || typeof intent !== "object" || !("id" in intent) || !("input" in intent) ||
          typeof intent.id !== "string" || !/^[a-f0-9-]{36}$/.test(intent.id)) return;
      const answer = await shortcut(intent.input, active).catch(() => "failed");
      if (!contents.isDestroyed() && frame === contents.mainFrame) {
        await frame.executeJavaScript(`window.reslopeShortcut?.finish(${JSON.stringify(intent.id)}, ${JSON.stringify(answer)})`);
      }
    }).catch(() => {});
  });
  const download = (event: { preventDefault(): void }, _item: unknown, from: unknown) => {
    if (from !== contents || !inFront()) event.preventDefault();
    else onDownload();
  };
  own.on("will-download", download);
  contents.once("destroyed", () => own.off("will-download", download));
  // A page cannot stop a reload, and the question it could ask would be a dialog of its own. The app asks before it: see unfinished.ts.
  contents.on("will-prevent-unload", event => event.preventDefault());

  // Asynchronous, so that a page that has just closed is a refusal like any other.
  // The end of a page is also news of both, and then nobody can ask the page anything.
  const says = () => { if (!contents.isDestroyed()) onPage(); };
  const sidebar = createSidebar(async script => contents.mainFrame.executeJavaScript(script), says);
  const reader = createReader(async script => contents.mainFrame.executeJavaScript(script), says, onHome);
  /** Another number on each page, and how many pages have begun to load. */
  let at = 0, left = 0, path = "";
  let stood: { place: "top" | "below"; zoom: number } | null = null, documents = 0, ground = colors.light.clear;
  const paint = () => view.setBackgroundColor(stood?.place === "top" ? colors.light.clear : ground);
  async function stand(place: "top" | "below", zoom: number) {
    if (stood?.place === place && stood.zoom === zoom || contents.isDestroyed()) return false;
    const mine = documents, before = stood;
    if (place === "top") view.setBackgroundColor(colors.light.clear);
    // A page that hangs shows itself after a moment: see base.css of apps/web.
    await Promise.race([pause(1000), contents.mainFrame.executeJavaScript(scripts.stand(place, zoom)).catch(() => {})]);
    if (mine !== documents || contents.isDestroyed()) return false;
    stood = { place, zoom };
    if (before?.place !== place) paint();
    return true;
  }
  const pathOf = (address: string) => address.replace(/[?#].*/s, "");
  /** A page often writes its own address anew, above all while it starts. That makes no other page of it. */
  const isSamePage = (address: string) => pathOf(address) === path;

  let trouble: Trouble | null = "loading", arrived = false, drawn = false, answered = false, turn = 0;
  /** Chromium left the page in the view empty. */
  let broken = false;
  /** The page in the view has been shown, so it can hold what the person is doing. */
  let whole = false;
  /** The steps Back and Forward that wait for a page, added up. */
  let steps = 0;
  const set = (next: Trouble | null, status?: number) => {
    if (next === trouble && next !== "down") return;
    trouble = next;
    onTrouble(next, status);
  };
  const show = () => {
    if (!drawn || !answered) return;
    whole = true;
    set(null);
  };

  function settle(result: SessionState) {
    if (result === "ready") {
      answered = true;
      return show();
    }
    answered = false;
    turn++;
    if (typeof result === "object") set("down", result.status);
    else set(result);
  }
  /** The session cookie after the last check, and until when the app does not check it again. */
  let sure = { cookie: "", until: 0 };
  const cookie = async () => (await own.cookies.get({ url: server.origin })).find(({ name }) => name.endsWith("reslope_session"))?.value ?? "";
  async function check() {
    const result = await personsSession();
    if (result === "ready") sure = { cookie: await cookie(), until: Date.now() + 60_000 };
    return result;
  }
  /** Without a person it is enough that the server answers. */
  const ask = async () => await check() ?? await reached();
  /**
   * What the interface asks for the person waits here until the person has a session. A session can end while its page is shown, and a request that
   * then failed, or a new load of the page, would lose what the person is doing. If there is no session, the request goes on and the server refuses it.
   * False if the person signed out: then it never leaves.
   */
  async function ready(method: string, address: string) {
    if (trouble === "signed-out") return false;
    if (!wantsSession(method, address, server)) return true;
    // The interface loads its page again when the answer names nobody, so a session that has just ended must be found before it asks.
    const asksWho = !namesAccount(method, address, server);
    // Not again while the app says what is wrong.
    if (trouble && trouble !== "loading") return !(asksWho && whole);
    if (!asksWho && Date.now() < sure.until && await cookie() === sure.cookie) return true;
    const mine = turn, result = await check();
    if (!asksWho || !whole || !result || result === "ready") return result !== "signed-out";
    // The page stays when it gets no answer. Without a connection it says so itself. A page that has loaded meanwhile has asked for itself.
    if (result !== "down" && typeof result !== "object" && mine === turn) settle(result);
    return false;
  }
  let told = "", read: string | undefined;
  const say = () => { if (told && drawn && !contents.isDestroyed()) contents.mainFrame.executeJavaScript(told).catch(() => {}); };
  /** Runs when the interface seems to be signed out. */
  async function checkSession() {
    const mine = turn, result = await check();
    if (result && result !== "ready" && mine === turn && !contents.isDestroyed()) settle(result);
    return result;
  }
  /** The page shows that nobody is signed in, and the person wants to go on. It can only have been told so in the minute before a check, so it loads again. */
  async function signInAgain() {
    const result = await checkSession();
    if (!result) signIn();
    else if (result === "ready" && !contents.isDestroyed()) reload();
  }
  // When the request leaves, because the person stays signed out whatever the server answers. Never for an uploaded page, whose origin is always another one.
  own.webRequest.onSendHeaders(({ method, url, initiatorOrigin }) => {
    if (initiatorOrigin !== server.origin || !isSignOut(method, url, server)) return;
    void signOut().then(person => { if (person && !contents.isDestroyed()) settle("signed-out"); });
  });
  own.webRequest.onCompleted(details => {
    const { statusCode, url, method } = details;
    const artifact = statusCode === 200 && fromInterface(details, server) && readArtifact(method, url, server);
    if (artifact) onRead(read = artifact);
    if (statusCode !== 401 || !fromInterface(details, server) || !mayInterfaceRequest(url, server) || trouble && trouble !== "loading") return;
    // The page stays, and what it asks for next gets its answer.
    sure.until = 0;
    void checkSession();
  });

  let disarm = () => {};
  /** Answers one page load from the app's files. The answer, the end of all loads, the end of the view, the next load or a few seconds end it. */
  function answerOnce(address: string) {
    disarm();
    const mine = prepared = { address };
    const timer = setTimeout(() => disarm(), 5000);
    disarm = () => {
      disarm = () => {};
      clearTimeout(timer);
      prepared = null;
      if (own.protocol.isProtocolHandled(scheme)) own.protocol.unhandle(scheme);
    };
    // While this is in place, it gets every request of the session. All but the page load fail.
    own.protocol.handle(scheme, ({ url }) => {
      if (prepared !== mine || withoutPlace(url) !== address) return Response.error();
      // First forgets the address, and leaves the network to the page before the page can run.
      disarm();
      return interfacePage(server, pageColors());
    });
  }

  /**
   * Not while a page is on its way. If the step then leads to the page that is still there, Chromium only stops the load. The stop can come when the new
   * page has arrived: it stays although the person has left it, and what it asks for is cut off, without any event about it.
   */
  const history = contents.navigationHistory, onItsWay = () => !arrived && contents.isLoadingMainFrame();
  function step(by: number) {
    if (onItsWay()) steps += by;
    // One after the other, because Chromium passes over pages that no person has clicked in.
    else for (let left = Math.abs(by); left--;) {
      if (by < 0 && history.canGoBack()) history.goBack();
      else if (by > 0 && history.canGoForward()) history.goForward();
    }
  }
  /** Later, because a load must not start inside the event of another one. */
  const takeSteps = () => void setImmediate(() => {
    const by = steps;
    steps = 0;
    if (by && !contents.isDestroyed()) step(by);
  });
  // The buttons at the side of a mouse. Chromium would take these steps by itself.
  contents.on("before-mouse-event", (event, { type, button }) => {
    const by = new Map<string | undefined, number>([["back", -1], ["forward", 1]]).get(button);
    if (!by || type !== "mouseDown" && type !== "mouseUp") return;
    event.preventDefault();
    if (type === "mouseUp") onStep(by);
  });

  /** What shows in this window. With `agents`, the guard stops what the browser would show, so no load begins. */
  const isPage = (address: string) => ["page", ...agents ? [] : ["browser"]].includes(destination(address, server) ?? "");
  // Every page load comes here first: of the app, of the page itself, and Back and Forward.
  contents.on("did-start-navigation", ({ url, isMainFrame, isSameDocument }) => {
    if (isMainFrame && !(isSameDocument && isSamePage(url))) left++;
    if (!isMainFrame || isSameDocument) return;
    if (!isPage(url)) return;
    answerOnce(withoutPlace(url));
    const mine = ++turn;
    // A page that is shown stays while the next one loads.
    if (trouble) set("loading");
    // They were for the page before. A step waits only once its load has begun, so this one takes none of its own.
    steps = 0;
    arrived = drawn = answered = whole = false;
    void ask().then(result => { if (mine === turn && !contents.isDestroyed()) settle(result); });
  });
  contents.on("did-navigate", (_event, address) => {
    arrived = true;
    broken = false;
    at = ++pages;
    path = pathOf(address);
    documents++;
    stood = null;
    paint();
    sidebar.page(false);
    reader.page(false);
    onPage();
    onAddress();
    takeSteps();
  });
  contents.on("did-navigate-in-page", (_event, address, isMainFrame) => {
    onAddress();
    if (!isMainFrame || isSamePage(address)) return;
    at = ++pages;
    path = pathOf(address);
    if (last && readerSlug(address, server) === null) setTimeout(() => {
      last = undefined;
      says();
    }, 500);
    // The colour of an artifact ends with its address.
    onPage();
  });
  contents.on("dom-ready", () => {
    // Also comes for Chromium's own error page, and late for the page that this one takes the place of.
    if (!arrived) return;
    drawn = true;
    say();
    sidebar.page(true);
    reader.page(true);
    show();
  });
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    if (!isMainFrame) return;
    // -3 is a load that was stopped or that another one took the place of. If its page had arrived, as after Back and Forward in
    // quick succession, Chromium leaves it empty. After any other failure it can do the same.
    if (code === -3) {
      if (arrived) {
        broken = true;
        whole = false;
      }
      return;
    }
    turn++;
    arrived = whole = false;
    set("down");
  });
  contents.on("did-stop-loading", () => {
    // Can also come for a load that another one took the place of.
    if (contents.isLoadingMainFrame()) return;
    disarm();
    takeSteps();
    if (trouble === "loading" && !arrived) set("down");
    // A load that was stopped before its page arrived leaves the page before it, whose requests got no answer meanwhile.
    // Not before this event, because a load that starts in the middle of a failure ends the same way.
    else if (arrived ? broken : !trouble) {
      const mine = turn;
      // The load that took its place can start right after this event.
      setTimeout(() => { if (mine === turn && !contents.isDestroyed()) reload(); }, 100);
    }
  });
  contents.on("render-process-gone", () => {
    turn++;
    whole = false;
    sidebar.page(false);
    reader.page(false);
    if (trouble !== "signed-out") set("ended");
  });
  contents.once("destroyed", () => {
    disarm();
    sidebar.page(false);
    reader.page(false);
  });

  // The promise is of no use: it also fails when the load before this one was stopped.
  const open = (address: string, shortcut = false) => {
    // A cached reader may belong to a different artifact, or access to it may
    // have ended. Keep the shell above it until the new page and session agree.
    if (shortcut) set("loading");
    contents.loadURL(address).catch(() => {});
  };
  const home = connection.baseUrl + "/";
  const reload = () => {
    turn++;
    const address = contents.getURL();
    // To load an address with a "#" again, such as that of an open discussion, would only move within the page.
    if (isPage(address) && address.includes("#")) contents.reload();
    else open(isPage(address) ? address : home);
  };
  let goesBack: Promise<void> | undefined;
  /** A second press while the first is under way changes nothing. */
  const back = (agreed = false) => goesBack ??= goBack(agreed).finally(() => { goesBack = undefined; });
  async function goBack(agreed: boolean) {
    const before = left;
    let heard = false;
    const asked = reader.press("back", true, 0, "").then(ran => { heard = ran; });
    await pause(1000);
    // One that is only busy gets as long as the strip gives it before it counts as silent.
    if (!heard) await Promise.race([asked, pause(1000)]);
    if (left !== before || contents.isDestroyed()) return;
    // A page that hangs would also hold up the next one, which comes in the same process.
    if (!heard) await endPage(contents);
    // It asks the person something, or holds what they wrote.
    else if (!agreed && await unfinishedNow()) return;
    if (!contents.isDestroyed()) open(home);
  }
  const unfinishedNow = async (patience?: number) => drawn && !contents.isDestroyed() && isUnfinished(async script => contents.mainFrame.executeJavaScript(script), patience);
  async function retry() {
    const mine = ++turn, result = await ask();
    if (mine !== turn || contents.isDestroyed()) return true;
    if (result !== "ready" || whole) settle(result);
    else {
      set("loading");
      reload();
    }
    return result === "ready";
  }
  open(initialPage ?? home);
  /** The address changes a moment before the page does, and until then the strip stays above the artifact. */
  let last: ReturnType<ServerView["reading"]>;
  function reading() {
    const slug = readerSlug(contents.getURL(), server);
    if (slug === null) return sidebar.kind() === "page" ? last : last = undefined;
    const said = reader.state() ?? undefined, zoom = contents.getZoomFactor();
    return last = { at, silent: reader.silent(), said: said && { ...said, tab: said.tab && { ...said.tab, left: said.tab.left * zoom, width: said.tab.width * zoom } }, slug };
  }
  const inReader = () => readerSlug(contents.getURL(), server) !== null;
  return { baseUrl: connection.baseUrl, view, sidebar, reader, reading, stand, stands: () => !!stood, ground: color => {
    ground = color;
    paint();
  }, color: () => inReader() ? sidebar.color() : undefined, artifact: () => inReader() ? read : undefined, reload, unfinished: unfinishedNow, back, tell: script => {
    if (script === told) return;
    told = script;
    say();
  }, show: artifact => open(home + "s/" + encodeURIComponent(artifact)), open,
  forget: async () => {
    const ask = async () => contents.mainFrame.executeJavaScript(forgetScript);
    let done = false;
    // A page that is just leaving never answers, and after a sign-out in the page it often is. The next one can.
    for (let n = 0; n < 2 && !done && !contents.isDestroyed(); n++) done = await Promise.race([pause(500, false), ask().then(done => done === true, () => false)]);
    if (done || contents.isDestroyed()) return done;
    settle("signed-out");
    await endPage(contents);
    return false;
  }, step, canStep: by => onItsWay() || (by < 0 ? history.canGoBack() : history.canGoForward()),
  // An upload asks by itself when the page goes back or forward: see upload-leave-guard.tsx.
  letGo: () => Promise.race([pause(500), contents.mainFrame.executeJavaScript(`void navigation.addEventListener("navigate", event => event.stopImmediatePropagation(), { capture: true, once: true })`).catch(() => {})]), retry, signedOut: () => settle("signed-out"), address: () => mayOpenPage(contents.getURL(), server) ? contents.getURL() : null };
}
