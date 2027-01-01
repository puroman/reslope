import "../shared/memory-storage";
import "./on-a-mac";
import "@reslope/ui/design/tokens.css";
import "@reslope/ui/design/window.css";
import "../../../apps/web/src/fonts.css";
import "../../../apps/desktop/src/app/app.css";
import type { Bridge, LibraryFacts, Offer, ReaderAct, Show, State } from "../../../apps/desktop/src/app/calls";
import type { MoveView } from "../../../apps/desktop/src/links/moves";
import type { Agent } from "../../../apps/desktop/src/agents/names";
import { INITIAL_ARTIFACTS, SERVERS } from "../shared/fixtures";

/* The desktop app's own page over the pages of the web app, as the window of the app lays them.
   What Electron does (two views, the material of the window, its three buttons) is imitated here. */
const params = new URLSearchParams(window.location.search);
const initialTheme: State["theme"] = params.get("theme") === "dark" ? "dark" : "light";
const style = document.createElement("style");
style.textContent = `
  html, body { background: var(--background); }
  #desktop-content-wrap {
    position: fixed;
    inset: 44px 0 0 0;
    z-index: 0;
    background: var(--background);
  }
  #desktop-content-wrap iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: var(--background);
  }
  /* Over an open sidebar the page goes up to the top of the window, and the sidebar lets the window's material through. */
  html[data-rail] #desktop-content-wrap { top: 0; }
  html[data-rail] :is(#desktop-content-wrap, iframe), html[data-rail] body { background: transparent; }
  html[data-rail] { background: var(--muted); }
  html[data-rail][data-glass] { background: color-mix(in oklch, var(--muted) 86%, transparent); }
  /* A dialog of the page dims the name of the server too. */
  html[data-rail][data-dialog] #desktop-content-wrap { z-index: 11; }
  html[data-rail] #mac-lights { top: 16px; left: 16px; }
  /* An artifact in full screen has the whole screen, as macOS shows it, without the buttons of the window. */
  html[data-full] #desktop-content-wrap { top: 0; }
  html[data-mac][data-full] #mac-lights { display: none; }
  /* Keep page.ts strip and overlays cleanly above the embedded desktop-web view */
  body > .strip { position: relative; z-index: 10; }
  body > .center, body > .page { position: fixed; inset: 44px 0 0 0; z-index: 12; }
  body > .away { z-index: 18; }
  body > .menu { z-index: 20; }
  body > .scrim { z-index: 25; }
  body > .toast { z-index: 30; }
  /* Realistic macOS window traffic lights inside the 80px [data-mac] strip inset */
  #mac-lights {
    position: fixed;
    top: 15px;
    left: 14px;
    z-index: 15;
    display: none;
    gap: 8px;
    pointer-events: none;
  }
  html[data-mac] #mac-lights { display: flex; }
  #mac-lights i {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 0.5px rgba(0,0,0,0.18);
  }
  #mac-lights i:nth-child(1) { background: #ff5f57; }
  #mac-lights i:nth-child(2) { background: #febc2e; }
  #mac-lights i:nth-child(3) { background: #28c840; }
`;
document.head.appendChild(style);

const lights = document.createElement("div");
lights.id = "mac-lights";
lights.setAttribute("aria-hidden", "true");
lights.innerHTML = "<i></i><i></i><i></i>";
document.documentElement.appendChild(lights);

const wrap = document.createElement("div");
wrap.id = "desktop-content-wrap";
const contentFrame = document.createElement("iframe");
contentFrame.src = `./desktop-page.html?${new URLSearchParams({ path: params.get("path") ?? "/", theme: initialTheme })}`;
contentFrame.title = "Reslope Desktop Library";
wrap.appendChild(contentFrame);
document.documentElement.appendChild(wrap);

function toHexColor(rgb?: string): string | undefined {
  if (!rgb) return undefined;
  if (/^#[0-9a-f]{6}$/i.test(rgb)) return rgb;
  const m = rgb.match(/\d+/g);
  if (!m || m.length < 3) return undefined;
  return "#" + m.slice(0, 3).map(v => Number(v).toString(16).padStart(2, "0")).join("");
}

let seq = 1;
let currentServerId = "srv_studio";
let checkedServer: { name: string; address: string; signIn: boolean } | null = null;
let connectedAgents: NonNullable<LibraryFacts["agents"]> = [
  { agent: "claude", since: Date.now() - 4 * 86_400_000, used: Date.now() - 25 * 60_000, text: "claude mcp add --transport http reslope http://127.0.0.1:4310/mcp" },
];
let loginAtStart: LibraryFacts["login"] = "on";

let state: State = {
  number: seq,
  servers: SERVERS.map(s => ({
    id: s.id,
    name: s.name,
    address: s.address,
    title: s.name,
    account: s.here ? undefined : s.account,
    here: s.here || undefined,
    current: s.id === currentServerId,
    shared: Boolean(s.shared),
    signedIn: s.here ? undefined : s.signedIn,
    expired: s.expired,
    saved: true,
    unread: s.unreadCount > 0 ? { count: s.unreadCount, more: false } : undefined,
  })),
  trouble: null,
  sidebar: "open",
  theme: initialTheme,
  color: undefined,
  reader: undefined,
  signingIn: null,
  damaged: false,
  mac: true,
  here: { is: "running", since: Date.now() - 3 * 3_600_000 },
  updates: { is: "newest", version: "0.6.0", on: true, at: Date.now() - 42 * 60_000 },
  move: undefined,
};

const stateListeners = new Set<(s: State) => void>();
const showListeners = new Set<(s: Show) => void>();
const linkListeners = new Set<(o: Offer) => void>();

function emitState(patch: Partial<State> = {}) {
  seq += 1;
  state = { ...state, ...patch, number: seq };
  Object.assign(state, { rail: state.trouble || state.reader ? undefined : state.sidebar ?? undefined });
  for (const fn of stateListeners) fn(structuredClone(state));
}

function sendToContent(payload: Record<string, unknown>) {
  contentFrame.contentWindow?.postMessage({ type: "site:desktop-cmd", ...payload }, "*");
}

function makeMoveView(slug: string, forceMode?: "choose" | "both-changed" | "not-sent" | "get"): MoveView {
  const art = INITIAL_ARTIFACTS.find(a => a.slug === slug) ?? INITIAL_ARTIFACTS[0];
  const isLocal = currentServerId === "srv_local";
  const mode = forceMode ?? (isLocal ? (art.desktopMove?.state === "both-changed" ? "both-changed" : "not-sent") : "get");

  if (mode === "choose") {
    return {
      title: art.title,
      versions: art.versions.length,
      at: "choose",
      places: [
        { id: "srv_studio", server: "Reslope Studio", account: "maya@studio.test", signedIn: true },
        { id: "srv_origin", server: "Origin Personal", account: "maya@personal.test", signedIn: true },
        { id: "srv_acme", server: "Acme Engineering", account: "sam@acme.test", signedIn: true },
      ],
      press: { move: "new", seen: "", here: art.versions[0].id },
    };
  }
  if (mode === "get") {
    return {
      title: art.title,
      versions: art.versions.length,
      server: "Reslope Studio",
      at: "get",
      move: "first-get",
      press: { move: "first-get", place: "srv_studio", seen: "", here: "" },
    };
  }
  if (mode === "both-changed") {
    return {
      title: art.title,
      versions: art.versions.length,
      server: "Reslope Studio",
      account: "maya@studio.test",
      place: "srv_studio",
      at: "link",
      link: { there: true, state: "both-changed", notSent: 1, maySend: true, checkedAt: Date.now() - 2 * 60_000 },
      here: { at: Date.now() - 18 * 60_000, by: "Maya Chen" },
      there: { at: Date.now() - 45 * 60_000, by: "Leo Novak" },
      press: { move: "keep", place: "srv_studio", state: "both-changed", seen: "ver_tel_v2", here: "ver_tel_v2" },
    };
  }
  return {
    title: art.title,
    versions: art.versions.length,
    server: "Reslope Studio",
    account: "maya@studio.test",
    place: "srv_studio",
    at: "link",
    link: { there: true, state: "not-sent", notSent: 1, maySend: true, checkedAt: Date.now() - 90_000 },
    here: { at: Date.now() - 22 * 60_000, by: "Maya Chen" },
    there: { at: Date.now() - 2 * 86_400_000, by: "Leo Novak" },
    more: true,
    press: { move: "send", place: "srv_studio", state: "not-sent", seen: "", here: art.versions[0].id },
  };
}

const bridge: Bridge = {
  onState: fn => { stateListeners.add(fn); },
  onShow: fn => { showListeners.add(fn); },
  onLink: fn => { linkListeners.add(fn); },
  async state() { return structuredClone(state); },
  async cover(on) {
    wrap.style.pointerEvents = on ? "none" : "auto";
  },
  async leave() {},
  async openLink() {},
  async open(id) {
    currentServerId = id;
    const srv = state.servers.find(s => s.id === id);
    const trouble = srv?.expired ? "expired" : null;
    emitState({
      servers: state.servers.map(s => ({ ...s, current: s.id === id })),
      trouble,
      color: undefined,
      reader: undefined,
      sidebar: trouble ? null : state.sidebar ?? "open",
    });
    if (!trouble) sendToContent({ cmd: "switch-server", serverId: id });
  },
  async toggleSidebar() {
    sendToContent({ cmd: "toggle-sidebar" });
  },
  async readerAct(act: ReaderAct, on: boolean, x: number) {
    sendToContent({ cmd: "reader-act", act, on, x });
  },
  async openMenu() {},
  async check(address, allowInsecureHttp) {
    const clean = address.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (!clean || !clean.includes(".")) return { problem: "invalid", address };
    if (address.trim().startsWith("http://") && !allowInsecureHttp) return { problem: "insecure", address: clean };
    checkedServer = { name: clean.split(".")[0].replace(/^\w/, c => c.toUpperCase()) + " Reslope", address: clean, signIn: true };
    return { name: checkedServer.name, signIn: true };
  },
  async add() {
    const srv = checkedServer ?? { name: "Team Reslope", address: "team.example.test" };
    emitState({ signingIn: { step: "waiting", name: srv.name, address: srv.address, isNew: true } });
    setTimeout(() => {
      const id = `srv_${Date.now().toString(36)}`;
      emitState({
        servers: [
          ...state.servers.map(s => ({ ...s, current: false })),
          { id, name: srv.name, address: srv.address, title: srv.name, account: "maya@" + srv.address, current: true, signedIn: true, saved: true, shared: false },
        ],
        signingIn: { step: "done", name: srv.name, address: srv.address, account: "maya@" + srv.address, release: "0.6.0", isNew: true },
      });
    }, 1200);
  },
  async remove(id) {
    const remaining = state.servers.filter(s => s.id !== id);
    if (remaining.length && !remaining.some(s => s.current)) remaining[0].current = true;
    emitState({ servers: remaining, trouble: null });
  },
  async retry() {
    emitState({ trouble: null });
    return true;
  },
  async showLog() {},
  async library(): Promise<LibraryFacts> {
    return {
      folder: "/Users/maya/Library/Application Support/Reslope/library",
      used: 184_000_000,
      free: 128_400_000_000,
      login: loginAtStart,
      agents: connectedAgents,
    };
  },
  async restart() {
    emitState({ here: { is: "starting", step: "database", first: false, restart: 1 } });
    setTimeout(() => emitState({ here: { is: "running", since: Date.now() }, trouble: null }), 900);
  },
  async startWith() {
    emitState({ here: { is: "running", since: Date.now() }, trouble: null });
  },
  async getVersionBefore() {},
  async showFolder() {},
  async connectAgent(agent: Agent) {
    const cmds: Record<Agent, string> = {
      claude: "claude mcp add --transport http reslope http://127.0.0.1:4310/mcp",
      codex: "codex mcp add reslope --url http://127.0.0.1:4310/mcp",
      cursor: '{\n  "mcpServers": {\n    "reslope": {\n      "url": "http://127.0.0.1:4310/mcp"\n    }\n  }\n}',
    };
    connectedAgents = [
      ...connectedAgents.filter(a => a.agent !== agent),
      { agent, since: Date.now(), text: cmds[agent] },
    ];
  },
  async disconnectAgent(agent: Agent) {
    connectedAgents = connectedAgents.filter(a => a.agent !== agent);
  },
  async copyForAgent() {},
  async lookByItself(on) {
    if (state.updates) emitState({ updates: { ...state.updates, on } });
  },
  async lookForUpdate() {
    if (!state.updates) return;
    emitState({ updates: { ...state.updates, is: "looking" } });
    setTimeout(() => {
      emitState({ updates: { is: "ready", version: "0.6.0", next: "0.6.2", on: state.updates?.on ?? true } });
    }, 900);
  },
  async getUpdate() {
    emitState({ updates: { is: "newest", version: "0.6.2", on: state.updates?.on ?? true, at: Date.now() } });
  },
  async openAtLogin(on) {
    loginAtStart = on ? "on" : "off";
  },
  async approveLogin() {},
  async signIn(id) {
    const target = state.servers.find(s => s.id === id);
    if (!target) return;
    emitState({ signingIn: { step: "waiting", name: target.name, address: target.address, expected: target.account, isNew: false } });
    setTimeout(() => {
      emitState({
        servers: state.servers.map(s => s.id === id ? { ...s, signedIn: true, expired: false, current: true } : { ...s, current: false }),
        trouble: null,
        signingIn: { step: "done", name: target.name, address: target.address, account: target.account, release: "0.6.0", isNew: false },
      });
    }, 1000);
  },
  async addAccount(id) {
    const target = state.servers.find(s => s.id === id);
    if (!target) return;
    emitState({ signingIn: { step: "waiting", name: target.name, address: target.address, another: true, isNew: false } });
  },
  async signOut(id) {
    emitState({
      servers: state.servers.map(s => s.id === id ? { ...s, signedIn: false } : s),
      trouble: currentServerId === id ? "signed-out" : state.trouble,
    });
  },
  async signInAgain() {
    if (state.signingIn) emitState({ signingIn: { ...state.signingIn, step: "waiting" } });
  },
  async openBrowser() {},
  async copyAddress() { return true; },
  async stopSignIn() {
    if (state.signingIn) emitState({ signingIn: null });
  },
  async move(act) {
    if (act === "close") {
      emitState({ move: undefined });
      return;
    }
    if (act === "stop") {
      emitState({ move: state.move ? { ...state.move, at: "link", ending: { is: "stopped", n: 0, total: 1, first: false } } : undefined });
      return;
    }
    if (act === "send" || act === "new" || act === "first-get" || act === "get" || act === "keep" || act === "take") {
      const current = state.move;
      if (!current) return;
      emitState({ move: { ...current, at: "run", move: act, n: 1, total: 2 } });
      setTimeout(() => {
        emitState({
          move: {
            ...current,
            at: "link",
            link: { there: true, state: "same", checkedAt: Date.now() },
            ending: act === "first-get" || act === "get" ? { is: "got" } : act === "take" ? { is: "taken", title: `${current.title} (local copy)` } : undefined,
          },
        });
      }, 950);
      return;
    }
    if (act === "pick") {
      emitState({ move: makeMoveView("q4-design-review", "choose") });
    }
  },
};

(window as unknown as { reslope: Bridge }).reslope = bridge;

// Messages from the page inside and from the website around it
window.addEventListener("message", event => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "site:desktop-content-state") {
    document.documentElement.toggleAttribute("data-dialog", Boolean(msg.dialog));
    emitState({
      sidebar: msg.sidebar,
      color: toHexColor(msg.color),
      reader: msg.reader,
    });
    window.parent.postMessage({ type: "site:ready" }, "*");
  } else if (msg.type === "site:desktop-move") {
    emitState({ move: makeMoveView(msg.slug || "q4-design-review") });
  } else if (msg.type === "site:navigate" && typeof msg.to === "string") {
    for (const fn of showListeners) fn(null);
    if (currentServerId !== "srv_studio") void bridge.open("srv_studio");
    setTimeout(() => sendToContent({ cmd: "navigate", to: msg.to }), 40);
  } else if (msg.type === "site:desktop-glass") {
    document.documentElement.toggleAttribute("data-glass", Boolean(msg.on));
  } else if (msg.type === "site:desktop-show") {
    for (const fn of showListeners) fn(msg.show);
  } else if (msg.type === "site:desktop-sign-out") {
    for (const fn of showListeners) fn({ signOut: currentServerId });
  } else if (msg.type === "site:theme" && (msg.theme === "light" || msg.theme === "dark")) {
    emitState({ theme: msg.theme });
    sendToContent({ cmd: "theme", theme: msg.theme });
  }
});

contentFrame.addEventListener("load", () => {
  sendToContent({ cmd: "window", mac: state.mac });
  sendToContent({ cmd: "theme", theme: state.theme });
});

// Now boot the desktop app's own page.
void import("../../../apps/desktop/src/app/page");
