import { translatorFor } from "@reslope/contracts/i18n";
import type { Bridge, Screen, State } from "./calls";
import type { Problem } from "../servers/check";

declare global { interface Window { reslope: Bridge } }
/** Drawings from lucide-react, put in by build.mjs. */
declare const ICONS: Record<string, [tag: string, attributes: Record<string, string>][]>;

const t = translatorFor("en");
const app = window.reslope;

type Child = Node | string | false | null | undefined;
type Properties = Record<string, string | boolean | undefined | ((event: Event) => void)>;

/** Text always goes in as text, because servers choose their own names. */
function h(tag: string, properties: Properties = {}, ...children: Child[]) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (typeof value === "function") element.addEventListener(name, value);
    else if (value === true) element.setAttribute(name, "");
    else if (typeof value === "string") element.setAttribute(name, value);
  }
  element.append(...children.filter(child => child !== false && child !== null && child !== undefined));
  return element;
}

function icon(name: string, size = 16, look = "") {
  const svg = (tag: string, attributes: Record<string, string>) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) if (key !== "key") element.setAttribute(key, value);
    return element;
  };
  const drawing = svg("svg", { width: String(size), height: String(size), viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: look });
  drawing.append(...ICONS[name].map(([tag, attributes]) => svg(tag, attributes)));
  return drawing;
}

/** `focus` names a control, so that it keeps the focus when the view is drawn again. */
const button = (label: Child, look: string, click: () => void, properties: Properties = {}) =>
  h("button", { type: "button", class: look, click, ...properties }, label);

let state: State = { servers: [], trouble: null, mac: true };
let screen: Screen | "sign-in" | null = null, menu = false, removing: string | null = null;
let form: { address: string; problem?: Problem; shown?: string; checking?: boolean } = { address: "" };
/** Counts the forms, so that an answer for one that was cancelled is dropped. */
let turn = 0;

const current = () => state.servers.find(server => server.current);
const showing = () => screen ?? (!current() ? "welcome" : state.trouble);

function go(next: typeof screen) {
  turn++;
  screen = next;
  menu = false;
  removing = null;
  form = { address: "" };
  draw();
  document.querySelector<HTMLElement>("[data-first]")?.focus();
}

function openServer(id: string) {
  go(null);
  void app.open(id);
}

function toggleMenu(on: boolean) {
  menu = on;
  draw();
  const row = on && document.querySelector<HTMLElement>(".menu [aria-checked=true]");
  (row || document.querySelector<HTMLElement>(on ? ".menu button" : ".switch"))?.focus();
}

async function submit(address: string, allowInsecureHttp: boolean) {
  const mine = ++turn;
  form = { ...form, address, checking: true };
  draw();
  let result: Awaited<ReturnType<Bridge["check"]>>;
  try {
    result = await app.check(address, allowInsecureHttp);
    if (mine !== turn) return;
    if (!("problem" in result)) await app.add();
  } catch { result = { problem: "invalid", address }; }
  if (mine !== turn) return;
  if ("problem" in result) {
    form = { address, problem: result.problem, shown: result.address };
    draw();
    const field = document.querySelector<HTMLInputElement>(result.problem === "insecure" ? "#allow" : "#address")!;
    field.focus();
    // The field is new, and its caret would be in front of the address.
    if (field.id === "address") field.setSelectionRange(field.value.length, field.value.length);
    return;
  }
  go("sign-in");
}

const problems: Record<Problem, [icon: string, title: string, text: string]> = {
  invalid: ["circle-alert", t("This isn’t a web address"), t("Enter it as your browser shows it, for example team.example.test.")],
  insecure: ["lock-open", t("This address isn’t encrypted"), ""],
  unreachable: ["cloud-off", t("No answer from {address}"), t("Check the address and your connection. Some servers can only be reached on a company network or VPN.")],
  moved: ["circle-alert", t("{address} sends you to another address"), t("Open it in your browser, then enter the address that the browser shows.")],
  other: ["circle-alert", t("This isn’t a Reslope server"), t("Something answered at this address, but it isn’t Reslope. If Reslope lives under a path, include it: example.test/reslope.")],
  old: ["circle-arrow-up", t("This server runs an older Reslope"), t("The app needs 0.3.0 or newer. Ask the person who runs the server to update it. It still works in your browser.")],
  new: ["circle-arrow-up", t("This server needs a newer app"), t("Update the app to use this server. It still works in your browser.")],
};
/** The app says "Mac" as the prototype does, and "computer" on other systems. */
const insecureText = () => state.mac
  ? t("Anyone on the network between this Mac and the server can read your pages and your sign-in. Use an https:// address if the server has one.")
  : t("Anyone on the network between this computer and the server can read your pages and your sign-in. Use an https:// address if the server has one.");

function message(problem: Problem) {
  const [name, title, text] = problems[problem];
  return h("div", { class: problem === "insecure" ? "msg warn" : "msg bad", role: "alert" }, icon(name),
    h("div", {}, h("b", {}, t(title, { address: form.shown ?? "" })), h("span", {}, problem === "insecure" ? insecureText() : text)));
}

const card = (...children: Child[]) => h("main", { class: "center" }, h("div", { class: "card" }, ...children));
const glyph = (name: string, tone?: string) => h("span", { class: "glyph", "data-tone": tone }, icon(name, 20));

function addScreen() {
  const { address, problem, checking } = form;
  const insecure = problem === "insecure";
  const input = h("input", { id: "address", value: address, placeholder: "team.example.test", autocomplete: "off", spellcheck: "false",
    readonly: checking, "aria-invalid": problem && "true", "data-first": true }) as HTMLInputElement;
  const allow = h("input", { id: "allow", type: "checkbox", change: () => check() }) as HTMLInputElement;
  const send = h("button", { class: "btn primary", disabled: insecure || checking }, checking && icon("loader-circle", 16, "spin"),
    checking ? t("Checking…") : problem && !insecure ? t("Try again") : t("Continue")) as HTMLButtonElement;
  // The permission is for the address that was shown with the warning.
  const check = () => { send.disabled = insecure && input.value === address && !allow.checked; };
  if (insecure) input.addEventListener("input", check);
  return card(h("h1", {}, t("Add a server")), h("p", {}, t("Enter the address you use for Reslope in the browser.")),
    h("form", { class: "card", submit: event => {
      event.preventDefault();
      if (!checking && input.value.trim()) void submit(input.value, insecure && allow.checked && input.value === address);
    } },
    h("div", { class: "field" }, h("label", { for: "address" }, t("Server address")), input),
    problem && !checking && message(problem),
    insecure && !checking && h("label", { class: "check" }, allow, t("Connect without encryption to this server")),
    h("div", { class: "acts" }, send, button(t("Cancel"), "btn ghost", () => go(null)))));
}

const screens = {
  welcome: () => card(h("h1", {}, t("Welcome to Reslope")), h("p", {}, t("Add a server to see your team’s work.")),
    h("div", { class: "rows clip" }, h("button", { type: "button", class: "pick", "data-first": true, click: () => go("add") }, icon("server", 18),
      h("span", {}, h("b", {}, t("Add a server")), h("small", {}, t("You need its address and an account"))), icon("chevron-right")))),
  add: addScreen,
  "sign-in": () => {
    const { name = "", address = "" } = current() ?? {};
    return card(glyph("globe"), h("h1", {}, t("Signing in isn’t available yet")),
      h("p", {}, t("{name} is in your list of servers. A later version of the app will open your browser here, so that you can sign in.", { name })),
      h("div", { class: "rows" }, h("div", { class: "row" }, h("div", { class: "main" }, h("b", {}, name), h("small", {}, address)))),
      h("div", { class: "msg" }, icon("circle-alert"), h("span", {}, t("Until then you see only what the server shows without an account."))),
      h("div", { class: "acts" }, button(t("Open {name}", { name }), "btn primary", () => go(null), { "data-first": true })));
  },
  // Nothing to press. It appears only when the page takes a while.
  loading: () => h("main", { class: "center" }, h("p", { class: "wait", role: "status" }, icon("loader-circle", 16, "spin"), t("Loading…"))),
  ended: () => card(glyph("circle-alert", "warn"), h("h1", {}, t("This page stopped working.")), h("p", {}, t("This can happen when the computer runs out of memory. The server isn’t affected.")),
    h("div", { class: "acts" }, button(t("Reload page"), "btn primary", () => void app.retry(), { "data-first": true }))),
  down: () => card(glyph("cloud-off", "warn"), h("h1", {}, t("This server can’t be reached.")), h("p", {}, t("Nothing here can be read until it’s back.")),
    h("div", { class: "acts" }, button(t("Try again"), "btn primary", () => void app.retry(), { "data-first": true }))),
  servers: () => h("main", { class: "page" }, h("div", { class: "head" }, h("h1", {}, t("Settings"))),
    h("div", { class: "scroll" }, h("div", { class: "col" },
      h("div", { class: "sec" }, h("div", {}, h("h2", {}, t("Servers")), h("p", {}, t("You sign in to each server separately."))),
        h("button", { type: "button", class: "btn", "data-first": true, click: () => go("add") }, icon("plus"), t("Add server"))),
      state.servers.length > 0 && h("div", { class: "rows" }, ...state.servers.map(({ id, name, address, saved }) => h("div", { class: "row", "data-id": id },
        h("div", { class: "main" }, h("b", {}, name), h("small", {}, saved ? address : t("{address} · until you quit", { address }))),
        button(t("Open"), "btn sm", () => openServer(id)),
        button(icon("trash"), "btn ghost icon", () => {
          removing = id;
          draw();
          document.querySelector<HTMLElement>(".dialog button")?.focus();
        }, { "aria-label": t("Remove {name}", { name }) }))))))),
};

function strip() {
  const server = current();
  if (screen) {
    return h("header", { class: "strip" }, h("button", { type: "button", class: "back", click: () => go(null) }, icon("arrow-left", 14),
      h("span", {}, server ? t("Back to {name}", { name: server.name }) : t("Back"))));
  }
  const alone = state.servers.length < 2;
  return h("header", { class: "strip" }, h("button", { type: "button", class: "switch", "data-alone": alone, "aria-haspopup": "menu",
    "aria-expanded": String(menu), click: () => toggleMenu(!menu) },
  h("b", {}, server?.name ?? t("No server yet")), server && server.address !== server.name && h("span", {}, server.address), !alone && icon("chevrons-up-down", 14)));
}

function switcher() {
  const key = state.mac ? "⌘" : "Ctrl+";
  const item = (name: string, label: string, click: () => void, hint?: string) =>
    h("button", { type: "button", role: "menuitem", click }, icon(name), h("span", {}, label), hint && h("kbd", {}, hint));
  return h("div", { class: "menu", role: "menu", "aria-label": t("Servers"), keydown: moveInMenu },
    ...state.servers.map(({ id, name, address, current }, index) => h("button", { type: "button", class: "conn", role: "menuitemradio", "data-id": id,
      "aria-checked": String(current), click: () => openServer(id) },
    icon("check", 16, current ? "on" : "off"), h("span", { class: "what" }, h("b", {}, name), address !== name && h("small", {}, address)),
    index < 9 && h("kbd", {}, key + (index + 1)))),
    state.servers.length > 0 && h("hr"),
    item("plus", t("Add server"), () => go("add")), item("settings", t("Settings"), () => go("servers"), key + ","));
}

function moveInMenu(event: Event) {
  const { key } = event as KeyboardEvent;
  const items = [...document.querySelectorAll<HTMLElement>(".menu button")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[key];
  if (key === "Tab") toggleMenu(false);
  if (next === undefined && key !== "Tab") return;
  event.preventDefault();
  if (next !== undefined) items.at(next % items.length)?.focus();
}

function removeDialog() {
  const server = state.servers.find(({ id }) => id === removing);
  if (!server) return null;
  const close = () => {
    removing = null;
    draw();
    document.querySelector<HTMLElement>(`[data-id="${server.id}"] .icon`)?.focus();
  };
  return h("div", { class: "scrim" }, h("div", { class: "dialog", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "remove" },
    h("div", { class: "body" }, h("h2", { id: "remove" }, t("Remove {name}?", { name: server.name })), h("p", { class: "lead" }, server.address),
      h("ul", {}, h("li", {}, icon("server"), t("The artifacts stay on the server.")),
        h("li", {}, icon("trash"), t("What this app stored for this server on this computer is removed too, such as your sign-in and cookies.")))),
    h("div", { class: "acts" }, button(t("Cancel"), "btn", close), button(t("Remove"), "btn danger", () => {
      close();
      void app.remove(server.id);
    }))));
}

let covered = false, drawn: ReturnType<typeof showing> = null;
/** Parts that look the same stay in place, so that a message from the main process does not take a click or the focus away. */
function draw() {
  const name = showing(), dialog = removeDialog();
  // Without a screen its place stays, so that the menu keeps its own when a screen comes or goes.
  const under = [strip(), name ? screens[name]() : h("div")];
  if (dialog) for (const part of under) part.setAttribute("inert", "");
  document.documentElement.toggleAttribute("data-mac", state.mac);
  const parts = [...under, ...(menu ? [h("div", { class: "away", click: () => toggleMenu(false) }), switcher()] : []), ...(dialog ? [dialog] : [])];
  const old = [...document.body.children];
  for (const [index, part] of parts.entries()) {
    if (!old[index]) document.body.append(part);
    else if (!old[index].isEqualNode(part)) old[index].replaceWith(part);
  }
  for (const left of old.slice(parts.length)) left.remove();
  const cover = menu || !!screen;
  if (cover !== covered) void app.cover(covered = cover);
  // A screen that comes by itself is ready for Enter.
  if (name !== drawn && !menu) document.querySelector<HTMLElement>("[data-first]")?.focus();
  drawn = name;
}

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (menu) toggleMenu(false);
  else if (removing) document.querySelector<HTMLElement>(".dialog button")?.click();
  else if (screen) go(null);
});
app.onShow(next => go(next));
app.onState(next => {
  state = next;
  // A form keeps what was typed in it. Its screen does not depend on the list.
  if (screen === "add") return;
  const focused = document.activeElement !== document.body;
  draw();
  if (focused && document.activeElement === document.body) document.querySelector<HTMLElement>("[data-first]")?.focus();
});
void app.state().then(next => {
  state = next;
  draw();
});
