import "virtual:page-start";
import "../tailwind.css";
import "@reslope/ui/design/tokens.css";
import { createArtifactClient } from "@reslope/client";
import { listenForBackSteps } from "@reslope/ui/comments/use-back-step";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, redirectDocument, type RouteObject } from "react-router";
import { RouterProvider } from "react-router/dom";
import { localeFor } from "../i18n";
import { createPageLoader } from "../page-loader";
import { READER_NAVIGATION_HEADER, type PageName } from "../presentation";
import { routes } from "../routes";
import { DocumentContext } from "./document";
import { Loading } from "./loading";
import "../base.css";
import "../fonts.css";

const basePath = document.querySelector<HTMLMetaElement>('meta[name="reslope-base-path"]')!.content;
const publicBase = window.location.origin + basePath;
const apiClient = createArtifactClient({ baseUrl: publicBase });
const loadPage = createPageLoader({
  // The agent guide and the approvals open in the browser, so their text, settings and requests are not read.
  apiClient: {
    ...apiClient, publishingGuide: async () => "", supportsDynamicRegistration: async () => false,
    oauthAuthorization: async () => ({ kind: "invalid", title: "", message: "" }),
  },
  basePath, publicBase: new URL(publicBase),
  requestLocale: () => localeFor(navigator.language) ?? "en",
});

/** The page this document opened with. The web app gives some pages a document of their own, and so does this. */
let opened: PageName | undefined;
const ownDocument = (page: PageName) => page === "share" || page === "editor";
const router = createBrowserRouter(routes(async (request, page, ...route) => {
  if (opened && (ownDocument(opened) || ownDocument(page))) return redirectDocument(request.url);
  const headers = new Headers(request.headers);
  if (page === "artifact") headers.set(READER_NAVIGATION_HEADER, "1");
  const result = await loadPage(new Request(request, { headers }), page, ...route);
  if (result instanceof Response) return result;
  const { data, init } = result;
  if (init?.status && init.status >= 400) data.errorStatus = init.status;
  if (!("instance" in data) && data.page !== "not-found" && data.page !== "unavailable") {
    data.instance = await apiClient.instance(AbortSignal.any([request.signal, AbortSignal.timeout(5000)])).catch(() => undefined);
  }
  if (!request.signal.aborted) opened ??= page;
  return data;
}).map(route => ({ ...route, HydrateFallback: Loading } as RouteObject)), { basename: basePath || "/" });

listenForBackSteps();
createRoot(document.getElementById("app")!).render(
  <DocumentContext.Provider value={{ basename: basePath || "/", publicBase }}>
    <RouterProvider router={router} />
  </DocumentContext.Provider>,
);
