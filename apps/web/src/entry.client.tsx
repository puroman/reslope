import "./tailwind.css";
import "@reslope/ui/design/tokens.css";
import { consumeLoginChange, loginChangeMarker } from "@reslope/ui/account/session-change";
import { canStartAutomaticLogin, tryAutomaticLogin } from "@reslope/ui/account/automatic-login";
import { listenForBackSteps } from "@reslope/ui/comments/use-back-step";
import { mountedPath } from "./paths";
import { hydrateRoot } from "react-dom/client";
import { createBrowserRouter, redirectDocument } from "react-router";
import { RouterProvider } from "react-router/dom";
import { DocumentContext, type DocumentState } from "./document";
import { repeatEarlyPress } from "./early-press";
import { localeFor } from "./i18n";
import { savedCopy } from "./launch-copy";
import { keepLibrary } from "./keep-library";
import { READER_NAVIGATION_HEADER, SHELL_MEDIA_TYPE, type ShellPage } from "./presentation";
import { routes } from "./routes";
import "./base.css";
import "./fonts.css";

const state = JSON.parse(document.getElementById("web-state")!.textContent!) as DocumentState;
const marker = loginChangeMarker();
const basePath = state.basename === "/" ? "" : state.basename;
const initial = Object.values(state.hydration.loaderData ?? {})[0] as ShellPage | undefined;
const canSignIn = initial?.instance?.signInEnabled || (initial && "identity" in initial && initial.identity.oidcEnabled);
const mayStartLogin = canSignIn && canStartAutomaticLogin(basePath);
if (marker || mayStartLogin) {
  void fetch(mountedPath(state.basename, "/api/v1/auth/me"), { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then(async response => {
    if (response.ok) {
      const { user, oidcEnabled, autoLogin } = await response.json();
      if (user === null || typeof user?.id === "string") consumeLoginChange(Boolean(user), marker, state.basename || "/");
      if (mayStartLogin && user === null && oidcEnabled === true && autoLogin === true) tryAutomaticLogin(basePath);
    }
  }).catch(() => { /* Another tab can detect the change on focus. */ });
}
const standaloneDocument = Object.hasOwn(state.hydration.loaderData ?? {}, "share");
listenForBackSteps();
const router = createBrowserRouter(routes(keepLibrary(async (request, page) => {
  if (page === "launch" && (initial?.page !== "launch" || initial.address !== new URL(request.url).pathname)) return redirectDocument(request.url);
  if (page === "launch" && state.publicBase !== location.origin + basePath) return { page: "not-found", locale: "en" } satisfies ShellPage;
  if (standaloneDocument || page === "share" || page === "authorize" || page === "activate") return redirectDocument(request.url);
  let errorStatus: number | undefined;
  try {
    const headers = new Headers({ accept: SHELL_MEDIA_TYPE });
    if (page === "artifact" || page === "launch") headers.set(READER_NAVIGATION_HEADER, "1");
    const response = await fetch(request.url, { headers, signal: request.signal, ...(page === "launch" && { cache: "no-store", redirect: "error" }) });
    if (!response.ok) errorStatus = response.status;
    if (response.headers.get("content-type") !== SHELL_MEDIA_TYPE) {
      // Another page came instead, such as a sign-in in front of the app.
      errorStatus ??= 401;
      throw new Error("Missing web route data");
    }
    const result = await response.json() as ShellPage;
    // Finish disabling local access before the denial can be displayed. A
    // reload straight from that screen may already be offline.
    if (page === "launch" && result.page === "launch" && result.result.state === "denied") {
      await savedCopy(location.origin + new URL(request.url).pathname, "disable").catch(() => {});
    }
    return result;
  } catch (error) {
    if (request.signal.aborted) throw error;
    if (page === "launch" && initial?.page === "launch") return { ...initial, result: { state: "offline" } } satisfies ShellPage;
    return { page: "unavailable", locale: localeFor(document.documentElement.lang) ?? "en", errorStatus } satisfies ShellPage;
  }
}, () => router)), { basename: state.basename, hydrationData: state.hydration });

hydrateRoot(document, (
  <DocumentContext.Provider value={state}>
    <RouterProvider router={router} />
  </DocumentContext.Provider>
));
repeatEarlyPress();
