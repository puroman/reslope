import { randomUUID } from "node:crypto";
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

const passHeader = "x-reslope-page";
const withoutHash = (address: string) => address.replace(/#.*$/, "");

/** The interface for one server, in its own browser session. It gets the rules of the shell, and no preload script. */
export function createServerView(isolated: WebPreferences, connection: Connection, { onTrouble, inFront, reached, signIn }: Host): ServerView {
  const own = session.fromPartition(partition(connection)), server = serverOf(connection);
  const scheme = server.origin.slice(0, server.origin.indexOf(":"));
  /** The one page load that the app answers itself, instead of the server. */
  let prepared: { address: string; pass: string | null } | null = null;
  guardSession(own, server, address => address === prepared?.address);
  serveFiles(own, server);
  // Dialogs of a page would cover the whole window, and a page that loads could take the keyboard, even from behind.
  const view = new WebContentsView({ webPreferences: { ...isolated, session: own, disableDialogs: true, focusOnNavigation: false } });
  const contents = view.webContents;
  guardContents(contents, server, {
    openPage, signIn, isHistoryStep: address => !!prepared && !prepared.pass && prepared.address === withoutHash(address),
  });
  const download = (event: { preventDefault(): void }, _item: unknown, from: unknown) => {
    if (from !== contents || !inFront()) event.preventDefault();
  };
  own.on("will-download", download);
  contents.once("destroyed", () => own.off("will-download", download));
  // A page cannot stop a reload, and the question it could ask would be a dialog of its own.
  contents.on("will-prevent-unload", event => event.preventDefault());

  let trouble: Trouble | null = "loading", arrived = false, drawn = false, answered = false;
  const set = (next: Trouble | null) => {
    if (next === trouble) return;
    trouble = next;
    onTrouble(next);
  };
  const show = () => { if (drawn && answered) set(null); };

  let disarm = () => {};
  /** Answers one page load. Every way out ends in `disarm`: the answer, the end of the load (also when its page crashes), the end of the view, another load, or a few seconds. */
  function answerOnce(address: string, pass: string | null) {
    disarm();
    const mine = prepared = { address: withoutHash(address), pass };
    const end = () => { if (prepared === mine) disarm(); };
    const timer = setTimeout(end, 5000);
    disarm = () => {
      disarm = () => {};
      clearTimeout(timer);
      prepared = null;
      own.protocol.unhandle(scheme);
    };
    // While this is in place, it gets every request of the session. All but the prepared one fail.
    own.protocol.handle(scheme, ({ url, headers }) => {
      if (prepared !== mine || url !== mine.address || (pass && headers.get(passHeader) !== pass)) return Response.error();
      // First forgets the address, and leaves the network to the page before the page can run.
      end();
      return interfacePage(server);
    });
    return end;
  }
  contents.once("destroyed", () => disarm());

  let turn = 0;
  function openPage(address: string) {
    if (contents.isDestroyed()) return;
    const mine = ++turn;
    // A page that is shown stays while it loads again.
    if (trouble) set("loading");
    arrived = drawn = answered = false;
    const pass = randomUUID(), end = answerOnce(address, pass);
    contents.loadURL(address, { extraHeaders: `${passHeader}: ${pass}\n` })
      .catch(error => console.error(error.message))
      .finally(end);
    void reached().then(yes => {
      if (mine !== turn) return;
      answered = yes;
      if (yes) show();
      else set("down");
    });
  }
  // Back and Forward keep their place in the history only as the same navigation, which carries the used pass of its first load.
  // During one, the active entry is the one it leads to. For every other navigation it is still the page that is shown.
  let place = -1;
  const settle = () => { place = contents.navigationHistory.getActiveIndex(); };
  contents.on("did-start-navigation", ({ url, isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument || contents.navigationHistory.getActiveIndex() === place) return;
    // Some addresses open in the browser, but the page that says so can be in the history.
    if (["page", "browser"].includes(destination(url, server) ?? "")) contents.once("did-stop-loading", answerOnce(url, null));
  });
  contents.on("did-navigate-in-page", settle);
  contents.on("did-navigate", () => {
    arrived = true;
    disarm();
    settle();
  });
  contents.on("did-fail-load", (_event, code, _description, _address, isMainFrame) => {
    if (!isMainFrame) return;
    settle();
    // -3 is a load that was stopped or that another one took the place of. After any other failure Chromium can leave an empty page.
    if (code === -3) return;
    turn++;
    answered = false;
    set("down");
  });
  contents.on("dom-ready", () => {
    // Also comes for Chromium's own error page, and late for the page that this one takes the place of.
    if (!arrived) return;
    drawn = true;
    show();
  });
  contents.on("render-process-gone", () => {
    turn++;
    set("ended");
  });
  openPage(connection.baseUrl + "/");
  return { view, reload: () => openPage(contents.getURL() || connection.baseUrl + "/") };
}
