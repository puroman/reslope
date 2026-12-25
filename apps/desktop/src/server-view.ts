import type { Connection } from "@reslope/connections";
import { session, WebContentsView, type WebPreferences } from "electron";
import type { Trouble } from "./app/calls";
import { fromInterface, guardContents, guardSession } from "./guard";
import { interfacePage, serveFiles } from "./interface";
import { destination, isSignOut, mayInterfaceRequest, serverOf } from "./rules";

interface Host {
  /** Called with null when the page can be shown. */
  onTrouble(trouble: Trouble | null): void;
  /** The page is the one that people see, without a menu or a screen of the app above it. */
  inFront(): boolean;
  /** Whether the server answers. */
  reached(): Promise<boolean>;
  /** Makes sure that the person of this connection is signed in. Null if it has no person. */
  session(): Promise<SessionState | null>;
  /** The id of this connection's person. */
  account(): Promise<string | undefined>;
  /** Ends the sign-in when the person signs out in the interface. Resolves once that is sure, before the server has answered, and to false if the connection has no person. */
  signOut(): Promise<boolean>;
  /** The interface asks for a sign-in, and the connection has no person. */
  signIn(): void;
}

/** `renewed` is a new session, so what the page has loaded so far was for nobody. */
export type SessionState = "ready" | "renewed" | Exclude<Trouble, "loading" | "ended">;

export interface ServerView {
  view: WebContentsView;
  /** Opens the page again from the app's files, also after its process has ended. */
  reload(): void;
}

/** The interface for one server, in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, partition: string, { onTrouble, inFront, reached, session: personsSession, account, signOut, signIn }: Host): ServerView {
  const own = session.fromPartition(partition), server = serverOf(connection);
  const scheme = server.origin.slice(0, server.origin.indexOf(":"));
  /** The one page load that the app is about to answer itself, instead of the server. */
  let prepared: { address: string } | null = null;
  guardSession(own, server, address => address === prepared?.address, account);
  serveFiles(own, server);
  // Dialogs of a page would cover the whole window, and a page that loads could take the keyboard, even from behind.
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, disableDialogs: true, focusOnNavigation: false } });
  const contents = view.webContents;
  guardContents(contents, server, () => void checkSession().then(person => { if (!person) signIn(); }));
  const download = (event: { preventDefault(): void }, _item: unknown, from: unknown) => {
    if (from !== contents || !inFront()) event.preventDefault();
  };
  own.on("will-download", download);
  contents.once("destroyed", () => own.off("will-download", download));
  // A page cannot stop a reload, and the question it could ask would be a dialog of its own.
  contents.on("will-prevent-unload", event => event.preventDefault());

  let trouble: Trouble | null = "loading", arrived = false, drawn = false, answered = false, turn = 0;
  /** Chromium left the page in the view empty. */
  let broken = false;
  const set = (next: Trouble | null) => {
    if (next === trouble) return;
    trouble = next;
    onTrouble(next);
  };
  const show = () => { if (drawn && answered) set(null); };

  /** The last page load was for a new session. If the page needs one again, its cookie does not stay, and loading once more would not help. */
  let renewed = false;
  function settle(result: SessionState) {
    if (result === "renewed" && !renewed) {
      renewed = true;
      return reload();
    }
    if (result === "ready") renewed = false;
    if (result === "ready" || result === "renewed") {
      answered = true;
      return show();
    }
    answered = false;
    turn++;
    set(result);
  }
  /** Runs when the interface seems to be signed out. Resolves to false if the connection has no person. */
  async function checkSession() {
    const mine = turn, result = await personsSession();
    if (result && result !== "ready" && mine === turn && !contents.isDestroyed()) settle(result);
    return result !== null;
  }
  // When the request leaves, because the person stays signed out whatever the server answers. Never for an uploaded page, whose origin is always another one.
  own.webRequest.onSendHeaders(({ method, url, initiatorOrigin }) => {
    if (initiatorOrigin !== server.origin || !isSignOut(method, url, server)) return;
    void signOut().then(person => { if (person && !contents.isDestroyed()) settle("signed-out"); });
  });
  own.webRequest.onCompleted(details => {
    const { statusCode, url } = details;
    // Not again while the app says what is wrong.
    if (statusCode === 401 && fromInterface(details, server) && mayInterfaceRequest(url, server) && (!trouble || trouble === "loading")) void checkSession();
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
      if (prepared !== mine || url !== address) return Response.error();
      // First forgets the address, and leaves the network to the page before the page can run.
      disarm();
      return interfacePage(server);
    });
  }

  const isPage = (address: string) => ["page", "browser"].includes(destination(address, server) ?? "");
  // Every page load comes here first: of the app, of the page itself, and Back and Forward.
  contents.on("did-start-navigation", ({ url, isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument || !isPage(url)) return;
    answerOnce(url.replace(/#.*$/, ""));
    const mine = ++turn;
    // A page that is shown stays while the next one loads.
    if (trouble) set("loading");
    arrived = drawn = answered = false;
    void personsSession().then(async result => {
      const next = result ?? (await reached() ? "ready" : "down");
      if (mine === turn && !contents.isDestroyed()) settle(next);
    });
  });
  contents.on("did-navigate", () => {
    arrived = true;
    broken = false;
  });
  contents.on("dom-ready", () => {
    // Also comes for Chromium's own error page, and late for the page that this one takes the place of.
    if (!arrived) return;
    drawn = true;
    show();
  });
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    if (!isMainFrame) return;
    // -3 is a load that was stopped or that another one took the place of. If its page had arrived, as after Back and Forward in
    // quick succession, Chromium leaves it empty. After any other failure it can do the same.
    if (code === -3) {
      if (arrived) broken = true;
      return;
    }
    turn++;
    arrived = false;
    set("down");
  });
  contents.on("did-stop-loading", () => {
    // Can also come for a load that another one took the place of.
    if (contents.isLoadingMainFrame()) return;
    disarm();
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
    set("ended");
  });
  contents.once("destroyed", () => disarm());

  // The promise is of no use: it also fails when the load before this one was stopped.
  const open = (address: string) => { contents.loadURL(address).catch(() => {}); };
  const home = connection.baseUrl + "/";
  const reload = () => {
    turn++;
    open(isPage(contents.getURL()) ? contents.getURL() : home);
  };
  open(home);
  return { view, reload };
}
