import { shell, type Session, type WebContents } from "electron";
import { isShipped } from "./interface";
import { destination, isPress, mayInterfaceRequest, mayNavigate, mayRequest, mayUse, opensInBrowser, type Server } from "./rules";

/** `isPrepared` says whether the app is about to answer a page load at this address itself. */
export function guardSession(session: Session, server: Server, isPrepared: (address: string) => boolean) {
  session.webRequest.onBeforeRequest(({ url, resourceType, frame, initiatorOrigin }, done) => {
    // The page of the window never comes over the network.
    if (resourceType === "mainFrame" && !url.startsWith("devtools:")) return done({ cancel: !isPrepared(url) });
    // A frame can be gone by now, for example after a last message to the server.
    const own = frame ? !frame.parent : initiatorOrigin === server.origin;
    done({ cancel: !(own ? isShipped(url) || mayInterfaceRequest(url, server) : mayRequest(url, server.origin)) });
  });
  // The second lock: a page for the window that came from the server after all. The app's own answer does not pass here.
  session.webRequest.onHeadersReceived(({ resourceType, url }, done) => done({ cancel: resourceType === "mainFrame" && !url.startsWith("devtools:") }));
  const allowed = (contents: WebContents | null, permission: string, main: boolean) =>
    mayUse(permission, { main, origin: contents?.mainFrame.origin ?? "" }, server.origin);
  session.setPermissionRequestHandler((contents, permission, done, { isMainFrame }) => done(allowed(contents, permission, isMainFrame)));
  session.setPermissionCheckHandler((contents, permission, _origin, { isMainFrame }) => allowed(contents, permission, isMainFrame));
}

interface Window {
  /** Opens an address of the server from the app's own files. */
  openPage(address: string): void;
  /** Whether Back or Forward leads to this address, and the app is about to answer it. */
  isHistoryStep(address: string): boolean;
  signIn(): void;
}

export function guardContents(contents: WebContents, server: Server, { openPage, isHistoryStep, signIn }: Window) {
  // Pages can open windows by themselves, so one click, Enter or Space opens at most one address in the browser.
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
  function leave(address: string) {
    if (opensInBrowser(address, server.origin) && spendPress()) void shell.openExternal(address);
  }
  /** An upload can ask for a window right after a press in the interface. A pressed link has the focus, so that link has to lead to the address. */
  async function openPressed(address: string) {
    const link = await contents.mainFrame.executeJavaScript(`document.activeElement?.closest("a")?.href`).catch(() => null);
    if (link === address) await shell.openExternal(address);
  }
  /** Follows a link of the interface to an address of the server. */
  function follow(address: string, inWindow: boolean) {
    const to = destination(address, server);
    // An upload can also ask for a new window, so that needs a press.
    if (to === "sign-in" && (inWindow || spendPress())) signIn();
    else if (to === "browser" && spendPress()) void openPressed(address);
    else if (to && to !== "sign-in" && inWindow) openPage(address);
  }

  contents.setWindowOpenHandler(({ url }) => {
    // Electron does not say which frame asks. The press was in the frame that has the focus.
    if (destination(url, server) && contents.focusedFrame === contents.mainFrame) follow(url, false);
    else leave(url);
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", event => {
    if (event.isMainFrame ? isHistoryStep(event.url) : mayNavigate(event.url, server, event.frame?.url ?? server.origin)) return;
    event.preventDefault();
    if (event.isMainFrame && destination(event.url, server)) follow(event.url, true);
    else leave(event.url);
  });
  // The server can also send a frame elsewhere. Such an address may belong to this session, so it is not passed on.
  contents.on("will-redirect", event => {
    if (event.isMainFrame || !mayNavigate(event.url, server, event.frame?.url ?? server.origin)) event.preventDefault();
  });
}
