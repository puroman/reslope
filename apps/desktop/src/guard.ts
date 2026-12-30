import { shell, type Session, type WebContents } from "electron";
import { isShipped } from "./interface";
import { destination, isPress, mayInterfaceRequest, mayNavigate, mayRequest, mayUse, movedArtifact, namesAccount, opensInBrowser, type Server } from "./rules";

/** Whether the interface itself sent a request, and not an uploaded page in it. The frame can be gone by now, for example after a last message to the server. */
export const fromInterface = ({ frame, initiatorOrigin }: { frame?: { parent: unknown } | null; initiatorOrigin?: string }, server: Server) =>
  frame ? !frame.parent : initiatorOrigin === server.origin;

/** `isPrepared` says whether the app is about to answer a page load at this address itself, `account` whose interface it is, and `ready` is what a request of the interface waits for. It says whether the request may still leave. While the server is not `there`, another program can have its address, and nothing is sent to it. */
export function guardSession(session: Session, server: Server, isPrepared: (address: string) => boolean, account: () => Promise<string | undefined>, ready: (method: string, address: string) => Promise<boolean>, there: () => boolean) {
  const { host } = new URL(server.origin), gone = (url: string) => !there() && URL.parse(url)?.host === host;
  session.webRequest.onBeforeRequest((details, done) => {
    const { method, url, resourceType } = details;
    // The page of the window never comes over the network. No other request can take the answer that the app has for it.
    const page = resourceType === "mainFrame" && !url.startsWith("devtools:"), prepared = isPrepared(url);
    if (page || prepared) return done({ cancel: !(page && prepared) });
    if (gone(url)) return done({ cancel: true });
    if (!fromInterface(details, server)) return done({ cancel: !mayRequest(url, server.origin) });
    if (isShipped(url) || !mayInterfaceRequest(url, server)) return done({ cancel: !isShipped(url) });
    ready(method, url).then(go => done({ cancel: !go }), () => done({}));
  });
  // Without a session the server then refuses the request. Otherwise it could take an upload as one from a visitor.
  session.webRequest.onBeforeSendHeaders((details, done) => {
    const { method, url, requestHeaders } = details;
    // Again, because the server can have ended while the request waited.
    if (gone(url)) return done({ cancel: true });
    if (!fromInterface(details, server) || !namesAccount(method, url, server)) return done({});
    account().then(id => done(gone(url) ? { cancel: true } : id ? { requestHeaders: { ...requestHeaders, "Reslope-Account": id } } : {}), () => done({ cancel: true }));
  });
  // The second lock: a page for the window that came from the server after all. The app's own answer does not pass here.
  session.webRequest.onHeadersReceived(({ resourceType, url }, done) => done({ cancel: resourceType === "mainFrame" && !url.startsWith("devtools:") }));
  const allowed = (contents: WebContents | null, permission: string, main: boolean) =>
    mayUse(permission, { main, origin: contents?.mainFrame.origin ?? "" }, server.origin);
  session.setPermissionRequestHandler((contents, permission, done, { isMainFrame }) => done(allowed(contents, permission, isMainFrame)));
  session.setPermissionCheckHandler((contents, permission, _origin, { isMainFrame }) => allowed(contents, permission, isMainFrame));
}

/** With `agents`, the app has a place of its own for what the browser shows of a server. The browser is not signed in to the library on this computer, so it could open nothing there. */
export function guardContents(contents: WebContents, server: Server, signIn: () => void, askPerson: (what: "switch-account" | "sign-out") => void, move: (artifact: string) => void, openHere: (address: string) => Promise<boolean>, agents?: () => void, shortcut?: () => void) {
  // Pages can open windows by themselves, so one click, Enter or Space opens at most one address.
  let pressed = -Infinity;
  // These events also cover uploaded pages. "input-event" does not, because their frames have a process of their own.
  const press = (_event: unknown, input: Parameters<typeof isPress>[0]) => { if (isPress(input)) pressed = performance.now(); };
  contents.on("before-mouse-event", press);
  contents.on("before-input-event", press);
  function spendPress() {
    if (performance.now() - pressed > 1000) return false;
    pressed = -Infinity;
    return true;
  }
  /** An artifact of another server in the list opens in the app, and any other address in the browser. */
  async function leave(address: string) {
    // The reader asks before an artifact opens another page of its own server.
    if (!/^https?:/i.test(address) || destination(address, server) || !spendPress()) return;
    // Without the list of servers the browser opens it.
    if (!await openHere(address).catch(() => false) && opensInBrowser(address, server.origin)) await shell.openExternal(address);
  }
  /** An upload can ask for a window right after a press in the interface. A pressed link has the focus, so that link has to lead to the address. */
  async function openPressed(address: string) {
    const link = await contents.mainFrame.executeJavaScript(`document.activeElement?.closest("a")?.href`).catch(() => null);
    if (link !== address) return;
    // The app has no tabs.
    if (destination(address, server) === "page") contents.loadURL(address).catch(() => {});
    else if (agents) agents();
    else await shell.openExternal(address);
  }

  contents.setWindowOpenHandler(({ url }) => {
    const to = destination(url, server);
    // Electron does not say which frame asks. The press was in the frame that has the focus.
    if (!to || contents.focusedFrame !== contents.mainFrame) void leave(url);
    else if (to !== "switch-account" && to !== "sign-out" && to !== "move" && to !== "shortcut" && spendPress()) {
      if (to === "sign-in") signIn();
      else void openPressed(url);
    }
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", event => {
    const to = event.isMainFrame ? destination(event.url, server) : null;
    // server-view.ts answers the pages of the interface.
    if (event.isMainFrame ? to === "page" || to === "browser" && !agents : mayNavigate(event.url, server, event.frame?.url ?? server.origin)) return;
    event.preventDefault();
    if (to === "sign-in") signIn();
    else if (to === "shortcut") {
      if (event.initiator === contents.mainFrame && spendPress()) shortcut?.();
    }
    // The interface has a button for each of these. An uploaded page must not open them, whatever its frame may do.
    else if (to === "switch-account" || to === "sign-out" || to === "move" || to === "browser") {
      if (event.initiator !== contents.mainFrame) return;
      if (to === "move") move(movedArtifact(event.url)!);
      else if (to === "browser") agents!();
      else askPerson(to);
    }
    else void leave(event.url);
  });
  // The server can also send a frame elsewhere. Such an address may belong to this session, so it is not passed on.
  contents.on("will-redirect", event => {
    if (event.isMainFrame || !mayNavigate(event.url, server, event.frame?.url ?? server.origin)) event.preventDefault();
  });
}
