import "virtual:page-start";
import "../tailwind.css";
import "@reslope/ui/design/tokens.css";
import { createArtifactClient, instanceLook } from "@reslope/client";
import { instanceStyles } from "@reslope/contracts/look";
import { guardWrites } from "@reslope/ui/guard-writes";
import { listenForBackSteps } from "@reslope/ui/comments/use-back-step";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, redirectDocument, type RouteObject } from "react-router";
import { RouterProvider } from "react-router/dom";
import { localeFor } from "../i18n";
import { keepLibrary } from "../keep-library";
import { createPageLoader } from "../page-loader";
import { READER_NAVIGATION_HEADER, type PageName } from "../presentation";
import { routes } from "../routes";
import { ShortcutProvider } from "../shortcut-editor";
import { createShortcut } from "./create-shortcut";
import { DocumentContext } from "./document";
import { Loading } from "./loading";
import { onlyHere } from "./only-here";
import "../base.css";
import "../fonts.css";

if (navigator.platform.startsWith("Mac")) document.documentElement.dataset.window = "mac";
const basePath = document.querySelector<HTMLMetaElement>('meta[name="reslope-base-path"]')!.content;
// A session that the app opened at another server needs no token, so there the page asks for one only when a write was refused.
guardWrites(basePath, onlyHere() ? undefined : null);
const publicBase = window.location.origin + basePath;
// This page and the strip use the same checked values. The app supplies the last
// colors in the document, before the first frame or any answer from the server.
let sheet: CSSStyleSheet | undefined;
function showLook(instance: unknown) {
  const look = instanceLook(instance), value = JSON.stringify(look);
  if (document.documentElement.dataset.look === value) return;
  if (look.color || look.theme) {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets.push(sheet);
    }
    sheet.replaceSync(instanceStyles(look));
  } else sheet?.replaceSync("");
  document.getElementById("server-look")?.remove();
  document.documentElement.dataset.look = value;
}

const apiClient = createArtifactClient({ baseUrl: publicBase });
const loadPage = createPageLoader({
  // The agent guide and the approvals open in the browser, so their text, settings and requests are not read.
  apiClient: {
    ...apiClient, publishingGuide: async () => "",
    oauthAuthorization: async () => ({ kind: "invalid", title: "", message: "" }),
  },
  basePath, publicBase: new URL(publicBase),
  requestLocale: () => localeFor(navigator.language) ?? "en",
});

/** The page this document opened with. The web app gives a share page a document of its own, and so does this. */
let opened: PageName | undefined;
const router = createBrowserRouter(routes(keepLibrary(async (request, page, ...route) => {
  if (opened && (opened === "share" || page === "share")) return redirectDocument(request.url);
  const headers = new Headers(request.headers);
  if (page === "artifact") headers.set(READER_NAVIGATION_HEADER, "1");
  const result = await loadPage(new Request(request, { headers }), page, ...route);
  if (result instanceof Response) return result;
  const { data, init } = result;
  if (init?.status && init.status >= 400) data.errorStatus = init.status;
  if (!("instance" in data) && data.page !== "not-found" && data.page !== "unavailable") {
    data.instance = await apiClient.instance(AbortSignal.any([request.signal, AbortSignal.timeout(5000)])).catch(() => undefined);
  }
  if (!request.signal.aborted) {
    if (data.instance) showLook(data.instance);
    opened ??= page;
  }
  return data;
}, () => router)).map(route => ({ ...route, HydrateFallback: Loading } as RouteObject)), { basename: basePath || "/" });

// The app itself connects agents to the library on this computer. It hears of a page load, and not of a step of the router.
if (onlyHere()) document.addEventListener("click", event => {
  const link = event.target instanceof Element && event.target.closest("a");
  if (!link || ![basePath + "/for-agents", basePath + "/for-agents/reference"].includes(link.pathname)) return;
  event.preventDefault();
  window.location.assign(link.href);
}, true);

listenForBackSteps();
const platform = navigator.platform.startsWith("Mac") ? "darwin" : navigator.platform.startsWith("Win") ? "win32" : "linux";
createRoot(document.getElementById("app")!).render(
  <DocumentContext.Provider value={{ basename: basePath || "/", publicBase }}>
    <ShortcutProvider platform={platform} create={createShortcut(publicBase)}>
      <RouterProvider router={router} />
    </ShortcutProvider>
  </DocumentContext.Provider>,
);
