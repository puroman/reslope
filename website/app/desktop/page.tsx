import "../shared/memory-storage";
import "./on-a-mac";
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
import "../../../apps/web/src/desktop/reader-panel";
import { DocumentContext } from "../../../apps/web/src/desktop/document";
import { Loading } from "../../../apps/web/src/desktop/loading";
import { sha256Hex } from "../../../apps/web/src/sha256";
import { INITIAL_ARTIFACTS } from "../shared/fixtures";
import { keepLinksInside } from "../shared/links";
import { createMockReslopeApi, installMockEventSource } from "../shared/mock-api";

for (const method of ["replaceState", "pushState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["replaceState"]>) => {
    try { return original(...args); } catch { return undefined; }
  };
}

const PUBLIC_BASE = "https://studio.reslope.test";
// The window here has every page in its place from the start, so none has to wait unseen for it: see base.css of apps/web.
document.documentElement.style.setProperty("--window-wait", "0ms");
installMockEventSource();
try {
  if (!localStorage.getItem("reslope:pinned-folders")) {
    localStorage.setItem("reslope:pinned-folders", JSON.stringify({ [sha256Hex("usr_maya")]: ["fld_design", "?scope=collab", "?tag=type%3Adesign-review"] }));
  }
} catch {}
const api = createMockReslopeApi({ serverId: "srv_studio", signedIn: true, localOwner: false });
window.fetch = api.fetch;

function applyMoves(serverId: string) {
  const isLocal = serverId === "srv_local";
  window.__reslopeOnlyHere = isLocal;
  window.reslopeHere = isLocal ? undefined : "This Mac";
  const moves: Record<string, { server: string; state?: "same" | "not-sent" | "newer-there" | "both-changed" | "gone-there"; maySend?: boolean }> = {};
  for (const a of INITIAL_ARTIFACTS) {
    if (a.desktopMove && a.serverIds.includes("srv_local")) {
      moves[a.slug] = { ...a.desktopMove };
    }
  }
  window.reslopeMoves = moves;
  window.dispatchEvent(new Event("reslope:moves"));
}
applyMoves("srv_studio");

const apiClient = createArtifactClient({ baseUrl: PUBLIC_BASE, fetch: api.fetch });
const loadPage = createPageLoader({
  apiClient,
  basePath: "",
  publicBase: new URL(PUBLIC_BASE),
  requestLocale: () => "en",
});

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
  { initialEntries: [new URLSearchParams(window.location.search).get("path") || "/"] },
);

let readerAt = 1;
function reportHostState() {
  const loc = router.state.location;
  const isArtifact = /^\/s\/[^/]+/.test(loc.pathname) || /^\/v\/[^/]+/.test(loc.pathname);
  const sidebar = (document.documentElement.dataset.sidebar as "open" | "closed" | undefined) ?? null;
  const canvasColor = document.documentElement.dataset.canvasColor;
  const slugMatch = /^\/s\/([^/]+)/.exec(loc.pathname);
  const art = slugMatch ? INITIAL_ARTIFACTS.find(a => a.slug === decodeURIComponent(slugMatch[1])) : undefined;
  window.parent?.postMessage({
    type: "site:desktop-content-state",
    path: loc.pathname + loc.search,
    dialog: Boolean(document.querySelector(".ds-scrim, dialog:modal")),
    sidebar: isArtifact ? sidebar : (sidebar ?? "open"),
    color: isArtifact ? canvasColor : undefined,
    reader: isArtifact ? {
      at: readerAt,
      said: window.reslopeReader ?? undefined,
      silent: false,
      copies: window.__reslopeOnlyHere && art?.desktopMove ? { ...art.desktopMove } : undefined,
    } : undefined,
  }, "*");
}

router.subscribe(() => {
  readerAt += 1;
  setTimeout(reportHostState, 20);
});

window.addEventListener("reslope:reader", reportHostState);
const observer = new MutationObserver(reportHostState);
observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-sidebar", "data-canvas-color", "data-theme"] });

let dialog = false;
new MutationObserver(() => {
  const open = Boolean(document.querySelector(".ds-scrim, dialog:modal"));
  if (open !== dialog) { dialog = open; reportHostState(); }
}).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });

window.addEventListener("message", event => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "site:desktop-cmd") {
    if (msg.cmd === "toggle-sidebar") {
      window.dispatchEvent(new Event("reslope:toggle-sidebar"));
      setTimeout(reportHostState, 20);
    } else if (msg.cmd === "reader-act") {
      window.dispatchEvent(new CustomEvent("reslope:reader-act", { detail: { act: msg.act, on: msg.on, x: msg.x } }));
      setTimeout(reportHostState, 40);
    } else if (msg.cmd === "switch-server" && typeof msg.serverId === "string") {
      api.setServer(msg.serverId);
      api.setSignedIn(true);
      applyMoves(msg.serverId);
      void router.navigate("/");
      void router.revalidate();
      setTimeout(reportHostState, 60);
    } else if (msg.cmd === "navigate" && typeof msg.to === "string") {
      void router.navigate(msg.to);
      setTimeout(reportHostState, 60);
    } else if (msg.cmd === "window" && "window" in document.documentElement.dataset) {
      document.documentElement.dataset.window = msg.mac ? "mac" : "";
    } else if (msg.cmd === "theme" && (msg.theme === "light" || msg.theme === "dark")) {
      document.documentElement.dataset.theme = msg.theme;
      document.documentElement.style.colorScheme = msg.theme;
      try { localStorage.setItem("reslope:theme", msg.theme); } catch {}
      window.dispatchEvent(new StorageEvent("storage", { key: "reslope:theme", newValue: msg.theme }));
      setTimeout(reportHostState, 60);
    }
  }
});

// Intercept /for-agents links when on This Mac so they open Desktop Settings -> Agents
document.addEventListener("click", event => {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link) return;
  const href = link.getAttribute("href") ?? "";
  if (window.__reslopeOnlyHere && (href === "/for-agents" || href === "/for-agents/reference")) {
    event.preventDefault();
    window.parent?.postMessage({ type: "site:desktop-show", show: "agents" }, "*");
  }
}, true);

keepLinksInside(PUBLIC_BASE, to => void router.navigate(to));
listenForBackSteps();
createRoot(document.getElementById("app")!).render(
  <DocumentContext.Provider value={{ basename: "/", publicBase: PUBLIC_BASE }}>
    <RouterProvider router={router} />
  </DocumentContext.Provider>,
);
setTimeout(reportHostState, 120);
