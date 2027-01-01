import "../shared/memory-storage";
import "../../../apps/web/src/tailwind.css";
import "@reslope/ui/design/tokens.css";
import "../../../apps/web/src/base.css";
import "../../../apps/web/src/fonts.css";
import { createArtifactClient } from "@reslope/client";
import { listenForBackSteps } from "@reslope/ui/comments/use-back-step";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, type RouteObject } from "react-router";
import { RouterProvider } from "react-router/dom";
import { createPageLoader } from "../../../apps/web/src/page-loader";
import { READER_NAVIGATION_HEADER, type ShellPage } from "../../../apps/web/src/presentation";
import { routes } from "../../../apps/web/src/routes";
import { DocumentContext } from "../../../apps/web/src/desktop/document";
import { Loading } from "../../../apps/web/src/desktop/loading";
import { sha256Hex } from "../../../apps/web/src/sha256";
import { keepLinksInside } from "../shared/links";
import { createMockReslopeApi, installMockEventSource } from "../shared/mock-api";

// A page opened from a file has no address that history could change
for (const method of ["replaceState", "pushState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["replaceState"]>) => {
    try {
      return original(...args);
    } catch {
      return undefined;
    }
  };
}

const PUBLIC_BASE = "https://studio.reslope.test";
installMockEventSource();
// Pre-pin "Product Design" collection in the new unified sidebar for Maya so both pinned artifacts + pinned collection showcase live
try {
  if (!localStorage.getItem("reslope:pinned-folders")) {
    localStorage.setItem("reslope:pinned-folders", JSON.stringify({ [sha256Hex("usr_maya")]: ["fld_design", "?scope=collab", "?tag=type%3Adesign-review"] }));
  }
} catch {}
const api = createMockReslopeApi({ serverId: "srv_studio", signedIn: true });
window.fetch = api.fetch;

const apiClient = createArtifactClient({ baseUrl: PUBLIC_BASE, fetch: api.fetch });
const loadPage = createPageLoader({
  apiClient,
  basePath: "",
  publicBase: new URL(PUBLIC_BASE),
  requestLocale: () => "en",
});

const params = new URLSearchParams(window.location.search);
const initialPath = params.get("path") || "/";
const initialTheme = params.get("theme");
if (initialTheme === "light" || initialTheme === "dark") {
  document.documentElement.dataset.theme = initialTheme;
  try { localStorage.setItem("reslope:theme", initialTheme); } catch {}
} else {
  try { localStorage.setItem("reslope:theme", "light"); } catch {}
}

const router = createMemoryRouter(
  routes(async (request, page, ...rest) => {
    const headers = new Headers(request.headers);
    if (page === "artifact") headers.set(READER_NAVIGATION_HEADER, "1");
    const result = await loadPage(new Request(request, { headers }), page, ...rest);
    if (result instanceof Response) return result;
    const { data, init } = result;
    const shell = data as ShellPage;
    if (init?.status && init.status >= 400) shell.errorStatus = init.status;
    return shell;
  }).map(route => ({ ...route, HydrateFallback: Loading } as RouteObject)),
  { initialEntries: [initialPath] },
);

window.addEventListener("message", event => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "site:theme" && (msg.theme === "light" || msg.theme === "dark")) {
    document.documentElement.dataset.theme = msg.theme;
      document.documentElement.style.colorScheme = msg.theme;
    try { localStorage.setItem("reslope:theme", msg.theme); } catch {}
    window.dispatchEvent(new StorageEvent("storage", { key: "reslope:theme", newValue: msg.theme }));
  }
  if (msg.type === "site:navigate" && typeof msg.to === "string") {
    if (typeof msg.signedIn === "boolean") api.setSignedIn(msg.signedIn);
    void router.navigate(msg.to);
    if (msg.to === router.state.location.pathname + router.state.location.search) {
      void router.revalidate();
    }
  }
});

// Intercept direct clicks to /api/auth/login so sign-in landing works smoothly in mock mode
document.addEventListener("click", event => {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link) return;
  const href = link.getAttribute("href") ?? "";
  if (href.startsWith("/api/auth/login")) {
    event.preventDefault();
    api.setSignedIn(true);
    void router.navigate("/");
    void router.revalidate();
  }
}, true);

keepLinksInside(PUBLIC_BASE, to => void router.navigate(to));
listenForBackSteps();

createRoot(document.getElementById("app")!).render(
  <DocumentContext.Provider value={{ basename: "/", publicBase: PUBLIC_BASE }}>
    <RouterProvider router={router} />
  </DocumentContext.Provider>,
);
setTimeout(() => window.parent.postMessage({ type: "site:ready" }, "*"), 120);
