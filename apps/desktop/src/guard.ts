import { shell, type Session, type WebContents } from "electron";
import { mayNavigate, mayRequest, mayUse, opensInBrowser } from "./rules";

export function guardSession(session: Session, origin: string) {
  session.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !mayRequest(url, origin) }));
  const allowed = (contents: WebContents | null, permission: string, main: boolean) =>
    mayUse(permission, { main, origin: contents?.mainFrame.origin ?? "" }, origin);
  session.setPermissionRequestHandler((contents, permission, done, { isMainFrame }) => done(allowed(contents, permission, isMainFrame)));
  session.setPermissionCheckHandler((contents, permission, _origin, { isMainFrame }) => allowed(contents, permission, isMainFrame));
}

export function guardContents(contents: WebContents, origin: string) {
  // Pages can open windows by themselves, so one click, Enter or Space opens at most one address in the browser.
  let pressed = -Infinity;
  // These events also cover uploaded pages. "input-event" does not, because their frames have a process of their own.
  contents.on("before-mouse-event", (_event, { type }) => { if (type === "mouseUp") pressed = performance.now(); });
  contents.on("before-input-event", (_event, { type, key }) => {
    if (type === "keyDown" && ["Enter", " "].includes(key)) pressed = performance.now();
  });
  function leave(address: string) {
    if (!opensInBrowser(address) || performance.now() - pressed > 1000) return;
    pressed = -Infinity;
    void shell.openExternal(address);
  }

  contents.setWindowOpenHandler(({ url }) => {
    leave(url);
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", event => {
    if (mayNavigate(event.url, origin, { main: event.isMainFrame, address: event.frame?.url ?? origin })) return;
    event.preventDefault();
    leave(event.url);
  });
  // The server can also send a page elsewhere. Such an address may belong to this session, so it is not passed on.
  contents.on("will-redirect", event => {
    if (!mayNavigate(event.url, origin, { main: event.isMainFrame, address: event.frame?.url ?? origin })) event.preventDefault();
  });
}
