import type { Connection } from "@reslope/connections";
import { session, WebContentsView, type WebPreferences } from "electron";
import type { Trouble } from "./app/calls";
import { guardContents, guardSession } from "./guard";
import { interfacePage, serveFiles } from "./interface";
import { destination, partition, serverOf } from "./rules";

interface Host {
  /** Called with null when the page can be shown. */
  onTrouble(trouble: Trouble | null): void;
  /** The page is the one that people see, without a menu or a screen of the app above it. */
  inFront(): boolean;
  /** Whether the server answers. */
  reached(): Promise<boolean>;
  signIn(): void;
}

export interface ServerView {
  view: WebContentsView;
  /** Opens the page again from the app's files, also after its process has ended. */
  reload(): void;
}

/** The interface for one server, in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, { onTrouble, inFront, reached, signIn }: Host): ServerView {
  const own = session.fromPartition(partition(connection)), server = serverOf(connection);
  const scheme = server.origin.slice(0, server.origin.indexOf(":"));
  /** The one page load that the app is about to answer itself, instead of the server. */
  let prepared: { address: string } | null = null;
  guardSession(own, server, address => address === prepared?.address);
  serveFiles(own, server);
  // Dialogs of a page would cover the whole window, and a page that loads could take the keyboard, even from behind.
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, disableDialogs: true, focusOnNavigation: false } });
  const contents = view.webContents;
  guardContents(contents, server, signIn);
  const download = (event: { preventDefault(): void }, _item: unknown, from: unknown) => {
    if (from !== contents || !inFront()) event.preventDefault();
  };
  own.on("will-download", download);
  contents.once("destroyed", () => own.off("will-download", download));
  // A page cannot stop a reload, and the question it could ask would be a dialog of its own.
  contents.on("will-prevent-unload", event => event.preventDefault());

  let trouble: Trouble | null = "loading", arrived = false, drawn = false, answered = false, turn = 0;
  const set = (next: Trouble | null) => {
    if (next === trouble) return;
    trouble = next;
    onTrouble(next);
  };
  const show = () => { if (drawn && answered) set(null); };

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
    void reached().then(yes => {
      if (mine !== turn) return;
      answered = yes;
      if (yes) show();
      else set("down");
    });
  });
  contents.on("did-navigate", () => { arrived = true; });
  contents.on("dom-ready", () => {
    // Also comes for Chromium's own error page, and late for the page that this one takes the place of.
    if (!arrived) return;
    drawn = true;
    show();
  });
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    // -3 is a load that was stopped or that another one took the place of. After any other failure Chromium can leave an empty page.
    if (!isMainFrame || code === -3) return;
    turn++;
    arrived = false;
    set("down");
  });
  contents.on("did-stop-loading", () => {
    // Can also come for a load that another one took the place of.
    if (contents.isLoadingMainFrame()) return;
    disarm();
    if (trouble === "loading" && !arrived) set("down");
  });
  contents.on("render-process-gone", () => {
    turn++;
    set("ended");
  });
  contents.once("destroyed", () => disarm());

  // The promise is of no use: it also fails when the load before this one was stopped.
  const open = (address: string) => { contents.loadURL(address).catch(() => {}); };
  const home = connection.baseUrl + "/";
  open(home);
  return { view, reload: () => open(isPage(contents.getURL()) ? contents.getURL() : home) };
}
