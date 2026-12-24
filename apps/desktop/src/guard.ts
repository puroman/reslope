import { shell, type Session, type WebContents } from "electron";
import { mayNavigate, mayRequest, opensInBrowser } from "./rules";

export function guardSession(session: Session, origin: string) {
  session.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !mayRequest(url, origin) }));
  // Rule D.
  session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  session.setPermissionCheckHandler(() => false);
}

export function guardContents(contents: WebContents, origin: string) {
  // Pages can open windows by themselves, so one click or key press opens at most one address in the browser.
  let pressed = -Infinity;
  contents.on("input-event", (_event, { type }) => {
    if (type === "mouseUp" || type === "rawKeyDown" || type === "keyDown" || type === "gestureTap") pressed = performance.now();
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
