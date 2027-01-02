import { BRAND_COLOR, BRAND_MARK, instanceStyles, markColor, type InstanceLook } from "@reslope/client";
import { translatorFor } from "@reslope/contracts/i18n";
import { agents, names, type Access, type Agent } from "../agents/names";
import type { CommandLine } from "../command-line";
import type { Account, Bridge, Leaving, LibraryFacts, Offer, ReaderAct, Screen, State, Trouble } from "./calls";
import type { SigningIn, Step } from "../sign-in/flow";
import type { Problem } from "../servers/check";
import { reasons, type Reason } from "../local/reasons";
import type { Updates } from "../updates";
import { button, h, icon, svg, type Child } from "./elements";
import { moveWindow } from "./move";
import { differsAtEnd } from "./namesake";
import type { Word } from "../links/moves";
import { tab, tint } from "./tint";

declare global { interface Window { reslope: Bridge } }
const t = translatorFor("en");
const app = window.reslope;

/** What is wrong in the form for a server. */
type Fault = Problem | "unsaved" | "empty";
let state: State = { number: 0, servers: [], trouble: null, sidebar: null, theme: "system", signingIn: null, damaged: false, mac: true };
let screen: Screen | null = null, menu = false, asking: { id: string; what: "remove" | "sign-out" } | null = null, leaving: Leaving | null = null, asked: Leaving["what"] | undefined;
/** `starting` is a sign-in that the main process has not started yet, because something else on that server still ends. */
let form: { address: string; problem?: Fault; shown?: string; release?: string; status?: number; busyUntil?: number; checking?: boolean; starting?: SigningIn<InstanceLook> } = { address: "" };
/** The link from the browser that the question, the form or the sign-in on the screen is about, and until when a key or a click was probably meant for something else. */
let link: Offer | null = null, tooEarly = 0;
/** A line at the bottom that goes away by itself. */
let toast = "", toasted: ReturnType<typeof setTimeout> | undefined;
function tell(text: string) {
  clearTimeout(toasted);
  toast = text;
  if (text) toasted = setTimeout(() => { toast = ""; drawToast(); }, 4000);
  // A form keeps what was typed in it.
  if (screen === "add") drawToast();
  else draw();
  // The notice can take the room of the button that was pressed.
  if (text) document.activeElement?.scrollIntoView?.({ block: "nearest" });
}
const toastPart = () => toast && h("div", { class: "toast", role: "status" }, toast);
function drawToast() {
  document.querySelector(".toast")?.remove();
  if (toast) said.before(toastPart() as Node);
}
/** Counts the forms, so that an answer for one that was cancelled is dropped. */
let turn = 0;
/** How many windows about Get and Send the main process has not closed yet. A state from before that still has the window, and would bring it back. */
let closing = 0;
/** Takes a state unless a newer one is here already. */
function take(next: State) {
  if (next.number < state.number) return false;
  state = next;
  if (closing) state.move = undefined;
  return true;
}
const refresh = async () => take(await app.state());

const current = () => state.servers.find(server => server.current);
const signingIn = () => form.starting ?? state.signingIn;
const showing = () => screen ?? state.trouble ?? (current() ? null : "welcome");

/** The question about the link has no screen of its own. */
const linkAsks = () => !screen && link;
const mustAnswer = () => screen === "add" || screen === "sign-in" && signingIn()?.step !== "done" || !!asking || !!leaving || !!linkAsks() || !!state.move;

/** "Add a server" is there because of a Send that had none. */
let toSend = false;
function go(next: typeof screen, about: Offer | null = null, sends = false) {
  turn++;
  closeMove();
  if (next !== "sign-in") {
    link = about;
    // Also one that has not started yet, because the server takes a while to answer.
    void app.stopSignIn();
  }
  screen = next;
  toSend = sends;
  menu = false;
  asking = leaving = null;
  form = { address: next === "add" && about ? about.server : "" };
  toast = "";
  draw();
  document.querySelector<HTMLElement>("[data-first]")?.focus();
}

/** Starts a sign-in and shows it, with an account from the first moment. If the person is still signed in, there is none, and the server shows. False if the list of servers could not be written. */
async function signIn(start: () => Promise<void>, account?: Account, another = false) {
  const mine = ++turn;
  form = { ...form, checking: true };
  if (account) {
    form.starting = { look: account.look, step: "starting", name: account.name, address: account.address, expected: another ? undefined : account.account, another, isNew: false };
    screen = "sign-in";
    menu = false;
  }
  draw();
  const started = await start().then(() => true, () => false);
  await refresh();
  // What came in between has already stopped this one, and may have started another.
  if (mine !== turn) return true;
  // The form says it. Without one the screen from before comes back.
  if (started || account) go(state.signingIn ? "sign-in" : null);
  return started;
}

/** Asks the server on the screen again. Its page comes back by itself. */
async function tryAgain() {
  const mine = ++turn;
  form = { ...form, checking: true };
  toast = "";
  draw();
  const ready = await app.retry();
  await refresh();
  if (mine !== turn) return;
  form = { address: "" };
  tell(ready || state.trouble !== "down" ? "" : state.status ? t("{name} still answers with error {status}", { name: current()?.name ?? "", status: state.status }) : t("{name} still can’t be reached", { name: current()?.name ?? "" }));
  if (document.activeElement === document.body) focusFirst();
}

function openServer(id: string) {
  go(null);
  void app.open(id);
}

/** The person picks one of the accounts on this server. If there is no other one, they add one. */
async function switchAccount() {
  const mine = turn;
  // An account can have left the list a moment ago, and with one alone there is nothing to choose.
  await refresh();
  if (mine !== turn) return;
  const server = current();
  if (server?.shared) toggleMenu(true);
  else if (server) void signIn(() => app.addAccount(server.id), server, true);
}

/** Where the keyboard goes in the strip. */
const first = () => document.querySelector<HTMLElement>(".switch, .back") ?? document.querySelector<HTMLElement>(".strip button:enabled");
function toggleMenu(on: boolean) {
  if (on) {
    closeMove();
    if (linkAsks()) link = null;
    // Versions does not close by itself. Share, Comments or a dialog can hold something that the person has written.
    if (state.reader?.said?.open === "more") pressReader("more", false);
  }
  menu = on;
  draw();
  const row = on && document.querySelector<HTMLElement>(".menu [aria-checked=true]");
  (row || (on ? document.querySelector<HTMLElement>(".menu button") : first()))?.focus();
}

/** At once here, and the main process hears of it. A Send goes on without its window. */
function closeMove() {
  if (!state.move) return;
  state.move = undefined;
  closing++;
  void app.move("close", "", "", "", "").catch(() => {}).then(() => app.state()).finally(() => { closing--; }).then(renew, () => {});
}
function takeLink(next: Offer) {
  if (mustAnswer()) {
    // The later link to the same server takes the place of the one on the screen. Any other one is dropped.
    if (link?.server !== next.server) return tell(t("The link was not opened. Finish here, then open it again."));
    link = { ...next, accounts: link.accounts };
  } else {
    // Closes a menu or Settings.
    go(next.accounts.length ? null : "add", next.accounts.length === 1 ? null : next);
    if (next.accounts.length === 1) return void app.openLink(next.address, next.accounts[0]);
  }
  tooEarly = Date.now() + 1000;
  markEarly(document);
  setTimeout(() => markEarly(document), 1010);
  if (screen) void app.openLink(next.address, "");
}
/** Shows for how long a button does nothing. It is not `disabled`, because that would take the keyboard away from it. */
function markEarly(within: ParentNode) {
  for (const button of within.querySelectorAll("[data-early]")) {
    if (Date.now() < tooEarly) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
  }
}
/** A person who is not signed in there signs in first. Without a connection any more, the server is added again. */
function signInFor(place?: string) {
  const account = state.servers.find(({ id }) => id === place);
  if (!account) return go("add");
  closeMove();
  void signIn(() => app.signIn(account.id), account);
}

async function submit(address: string, allowInsecureHttp: boolean) {
  const mine = ++turn;
  form = { ...form, address, checking: true };
  draw();
  const result = !address.trim() ? { problem: "empty" as const, address } : await app.check(address, allowInsecureHttp).catch(() => ({ problem: "invalid" as const, address }));
  if (mine !== turn) return;
  if ("problem" in result) {
    const { problem, address: shown, release, status, retryAfter }: { problem: Fault; address: string; release?: string; status?: number; retryAfter?: number } = result;
    form = { address, problem, shown, release, status, busyUntil: retryAfter && Date.now() + retryAfter * 1000 };
  }
  else if (await signIn(app.add)) return;
  else form = { address, problem: "unsaved" };
  draw();
  const field = document.querySelector<HTMLInputElement>(form.problem === "insecure" ? "#allow" : "#address")!;
  field.focus();
  // In the smallest window the button is below the edge.
  document.querySelector(".acts")!.scrollIntoView({ block: "nearest" });
  // The field is new, and its caret would be in front of the address.
  if (field.id === "address") field.setSelectionRange(field.value.length, field.value.length);
}

/** The first release that can sign in an app. */
const oldest = "0.3.1";
const oldTitle = (release?: string) => release ? t("This server runs Reslope {release}", { release }) : t("This server runs an older Reslope");
const oldText = t("The server has to be on version {version} or newer. Ask the person who runs it to update it. Until then, use it in your browser.", { version: oldest });
const newTitle = t("This app is too old for this server"), newText = t("Update the app. Until then, use the server in your browser.");

const unsaved: [icon: string, title: string, text: string] = ["circle-alert", t("The server couldn’t be saved"), t("The app can’t write its list of servers on this computer. Check that there is free space, then try again.")];

const problems: Record<Fault, [icon: string, title: string, text: string]> = {
  unsaved,
  empty: ["circle-alert", t("There is no address yet"), t("Enter it as your browser shows it, for example team.example.test.")],
  busy: ["circle-alert", t("{address} is busy"), ""],
  invalid: ["circle-alert", t("This isn’t a web address"), t("Enter it as your browser shows it, for example team.example.test.")],
  insecure: ["lock-open", t("This address isn’t encrypted"), ""],
  unreachable: ["cloud-off", t("No answer from {address}"), t("Check the address and your connection. Some servers can only be reached on a company network or VPN.")],
  moved: ["circle-alert", t("{address} sends you to another address"), t("Open it in your browser, then enter the address that the browser shows.")],
  other: ["circle-alert", t("This isn’t a Reslope server"), t("Something answered at this address, but it isn’t Reslope. If Reslope lives under a path, include it: example.test/reslope.")],
  old: ["circle-arrow-up", oldTitle(), oldText],
  new: ["circle-arrow-up", newTitle, newText],
};
/** The app says "Mac" as the prototype does, and "computer" on other systems. */
const insecureText = () => state.mac
  ? t("Anyone on the network between this Mac and the server can read your pages and your sign-in. Use an https:// address if the server has one.")
  : t("Anyone on the network between this computer and the server can read your pages and your sign-in. Use an https:// address if the server has one.");

/** The server answers, but only with an error. */
const errorTitle = (address: string, status: number) => t("{address} answers with error {status}", { address, status });
const errorText = t("The server isn’t working right now. Try again in a few minutes, or ask the person who runs it.");

function message(problem: Fault) {
  const { status, shown = "" } = form, [name, title, text] = status ? ["circle-alert", errorTitle(shown, status), errorText] : problems[problem];
  return h("div", { class: problem === "insecure" ? "msg warn" : "msg bad", role: "alert", id: "wrong" }, icon(name),
    h("div", {}, h("b", {}, problem === "old" ? oldTitle(form.release) : t(title, { address: shown })), problem === "busy" ? h("span", { "data-left": true, "aria-live": "off" }, busyText()) : h("span", {}, problem === "insecure" ? insecureText() : text)));
}

const card = (...children: Child[]) => h("main", { class: "center" }, h("div", { class: "card" }, ...children));
const glyph = (name: string, tone?: string) => h("span", { class: "glyph", "data-tone": tone }, icon(name, 20));

/** The keyboard waits on the title: where Cancel is the only button, and for what comes by a link in the middle of something else. */
const onTitle = { tabindex: "-1", "data-first": true };
function addScreen() {
  const { address, problem, checking } = form;
  const insecure = problem === "insecure";
  const input = h("input", { id: "address", value: address, placeholder: "team.example.test", autocomplete: "off", spellcheck: "false",
    readonly: checking || !!link?.shortcut, "aria-invalid": problem && "true", "aria-describedby": problem && "wrong", "data-first": !link, input: () => changed() }) as HTMLInputElement;
  const allow = h("input", { id: "allow", type: "checkbox", change: () => { send.disabled = !allow.checked; } }) as HTMLInputElement;
  const send = h("button", { class: "btn primary", disabled: insecure || checking || problem === "busy" && !!wait(), "data-wait": problem === "busy", "data-early": !!link }, checking && icon("loader-circle", 16, "spin"),
    checking ? t("Checking…") : problem && !insecure ? t("Try again") : t("Continue")) as HTMLButtonElement;
  const about = problem && !checking && message(problem), permission = insecure && !checking && h("label", { class: "check" }, allow, t("Connect without encryption to this server"));
  /** What the app said, and the permission, are about the address from before. The field stays, with its caret. */
  function changed() {
    form = { address: input.value };
    for (const old of [about, permission]) if (old) old.remove();
    for (const name of ["aria-invalid", "aria-describedby"]) input.removeAttribute(name);
    send.removeAttribute("data-wait");
    send.disabled = false;
    send.textContent = t("Continue");
  }
  return card(h("h1", { ...link && onTitle }, t("Add a server")), h("p", {}, link?.shortcut ? t("Reconnect the original account on {address} to open this shortcut. Continue only if you know this server.", { address: link.server }) : link ? t("A link in your browser leads to {address}. Continue only if you know this server.", { address: link.server }) : (toSend ? t("To send an artifact, add a server first.") + " " : "") + t("Enter the address you use for Reslope in the browser.")),
    h("form", { class: "card", submit: event => {
      event.preventDefault();
      if (link && Date.now() < tooEarly) return;
      if (!checking) void submit(input.value, insecure && allow.checked && input.value === address);
    } },
    h("div", { class: "field" }, h("label", { for: "address" }, t("Server address")), input),
    about, permission,
    h("div", { class: "acts" }, send, button(t("Cancel"), "btn ghost", () => go(null)))));
}

/** What a sign-in that did not work, or a session that cannot be used, looks like. `declined` and `expired` are one screen in the prototype. */
function reason(step: Exclude<Step, "starting" | "waiting" | "finishing" | "done">, { name, address, account = "", expected, release, status, isNew, there }: Omit<SigningIn<InstanceLook>, "step">): Child[] {
  const say = (drawing: string, tone: string, title: string, text: string) => [glyph(drawing, tone), h("h1", {}, title), h("p", {}, text)];
  const added = isNew ? " " + t("Nothing was added.") : "";
  switch (step) {
    case "declined": case "expired": return say("circle-x", "danger", t("Sign-in wasn’t approved"),
      t("{address} said the request was declined or timed out.", { address }) + added);
    case "timed-out": return say("circle-x", "danger", t("Sign-in took too long"), t("Your browser didn’t come back within ten minutes.") + added);
    case "wrong-account": return say("user-round-check", "warn", t("You signed in as {account}", { account }),
      link?.shortcut ? t("Use the account that created this shortcut. Choose Switch account in your browser and sign in again.")
        : t("This sign-in is for {expected} on {name}. In the browser, choose Switch account and sign in as that one.", { name, expected: expected ?? "" }));
    case "already-signed-in": return there?.ended
      ? say("key-round", "warn", t("Your sign-in as {account} has ended", { account }), t("This account on {name} is already in the app. Sign in to it again, or choose another one in the browser.", { name }))
      : say("user-round-check", "warn", t("You’re already signed in as {account}", { account }), t("This account on {name} is already in the app. In the browser, choose Switch account and sign in as the other one.", { name }));
    case "offline": return status ? say("circle-alert", "warn", errorTitle(address, status), errorText) : say("cloud-off", "warn", t("No answer from {address}", { address }), t("Check the address and your connection. Some servers can only be reached on a company network or VPN."));
    case "busy": return say("circle-alert", "warn", t("{name} is busy", { name }), busyText());
    case "too-old": return say("circle-arrow-up", "warn", oldTitle(release), oldText);
    case "too-new": return say("circle-arrow-up", "warn", newTitle, newText);
    case "unsaved": return say(unsaved[0], "warn", unsaved[1], unsaved[2]);
    case "storage": return say("key-round", "warn", t("Your sign-in can’t be kept safely"), state.mac
      ? t("The app keeps it only in the system’s keychain, and the keychain can’t be used right now.")
      : t("The app keeps it only in a password store. Unlock yours, or set up GNOME Keyring or KWallet. Then try again."));
    case "off": return say("circle-alert", "warn", t("Sign-in isn’t set up on this server"), t("Ask the person who runs the server to set up sign-in."));
  }
}

/** How long a busy server still wants to be left alone, as 1:30 or as 2 h 5 min. Empty when the time is over. */
function wait() {
  const seconds = Math.ceil((((screen === "add" ? form : state).busyUntil ?? 0) - Date.now()) / 1000), minutes = Math.ceil(seconds / 60);
  if (seconds >= 3600) return t("{hours} h", { hours: Math.floor(minutes / 60) }) + (minutes % 60 ? " " + t("{minutes} min", { minutes: minutes % 60 }) : "");
  return seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "";
}
const busyText = () => wait() ? t("It got too many requests. You can try again in {time}.", { time: wait() }) : t("It got too many requests. You can try again now.");
/** Brings the card up to date in place. A new one would take the focus and a click that has just begun away from its buttons. */
function countDown() {
  const again = document.querySelector<HTMLButtonElement>("[data-wait]");
  if (!again) return;
  (document.querySelector("[data-left]") ?? document.querySelector(".card > p"))!.textContent = busyText();
  again.disabled = !!wait() || !!form.checking;
}
const againButton = (step: string, again: () => void) => button(t("Try again"), "btn primary", again, { "data-first": true, "data-wait": step === "busy", disabled: step === "busy" && !!wait() });
// At the end the button is ready for Enter.
setInterval(() => {
  countDown();
  if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-wait]")?.focus();
}, 1000);

/** In place of the interface, for a person whose session cannot be opened. */
const stopped = (step: Extract<Trouble, "busy" | "too-old" | "too-new" | "storage">) =>
  card(...reason(step, { name: "", address: "", ...current(), isNew: false }), h("div", { class: "acts" }, retryButton(t("Try again"), step === "busy")));

/** The one thing to do on a screen. It says when the app is at it. */
const mainButton = (label: string, click: () => void, waits = false, look = "btn primary") => h("button", { type: "button", class: look, disabled: form.checking || waits && !!wait(), "data-first": true, "data-wait": waits, click },
  form.checking && icon("loader-circle", 16, "spin"), form.checking ? t("Checking…") : label);
const signInButton = () => mainButton(t("Sign in"), () => void signIn(() => app.signIn(current()?.id ?? ""), current()));
const retryButton = (label: string, waits = false) => mainButton(label, () => void tryAgain(), waits);

function signInLook() {
  const now = signingIn();
  return now ? now.look ?? state.servers.find(item => item.address === now.address)?.look : current()?.look;
}

function signInScreen() {
  const look = signInLook();
  const symbol = look ? serverMark(look) : glyph("globe");
  const back = button(t("Cancel"), "btn ghost", () => go(null));
  const now = signingIn();
  if (!now) {
    const { name = "", address = "" } = current() ?? {};
    return card(symbol, h("h1", {}, t("Sign in to {name}", { name })), h("p", {}, t("Your browser opens {address}. Sign in there and approve full access for Reslope. Then you return here.", { address })),
      h("div", { class: "acts" }, signInButton(), back));
  }
  const { step, name, address, expected, account = "", release, another, there } = now;
  if (step === "starting" || step === "waiting") {
    const open = step === "waiting";
    return card(symbol, h("h1", { ...!open && onTitle }, another ? t("Add another account on {name}", { name }) : open ? t("Finish signing in with your browser") : t("Preparing sign-in")),
      h("p", {}, link?.shortcut ? t("Sign in with the account that created this shortcut. Reslope will check your access before opening it.")
        : another ? t("Sign in as the other account in your browser and approve full access for Reslope. Then you return here.")
        : expected ? t("Sign in to {name} as {expected} and approve full access for Reslope. Then you return here.", { name, expected })
        : open ? t("We opened {address} in your browser. Sign in there and approve full access for Reslope. Then you return here.", { address })
        : t("Your browser opens {address}. Sign in there and approve full access for Reslope. Then you return here.", { address })),
      h("div", { class: "msg", role: "status" }, icon("loader-circle", 16, "spin"), h("span", {}, open ? t("Waiting for your browser…") : t("Waiting for {address}…", { address }))),
      h("div", { class: "acts" }, button(t("Open the browser again"), "btn", () => void app.openBrowser(), { "data-first": open, disabled: !open }),
        !expected && button(t("Copy link"), "btn ghost", () => void app.copyAddress().then(done => tell(done ? t("Copied") : t("This link no longer works. Start the sign-in again."))), { disabled: !open }), back));
  }
  if (step === "finishing") {
    return card(symbol, h("h1", onTitle, t("Finishing your sign-in")), h("p", {}, t("You’re back from your browser. Opening your account on {name}.", { name })),
      h("div", { class: "msg", role: "status" }, icon("loader-circle", 16, "spin"), h("span", {}, t("Waiting for {address}…", { address }))), h("div", { class: "acts" }, back));
  }
  if (step === "done") {
    return card(glyph("check", "good"), h("h1", {}, t("Signed in to {name}", { name })),
      h("div", { class: "rows" }, h("div", { class: "row" }, h("i", { class: "who", "aria-hidden": "true" }, [...account][0]?.toUpperCase()),
        h("div", { class: "main wrap" }, h("b", {}, ...breakable(account)), h("small", {}, release ? `${address} · Reslope ${release}` : address)))),
      h("div", { class: "acts" }, button(t("Open {name}", { name }), "btn primary", () => go(null), { "data-first": true })));
  }
  if (step === "already-signed-in") {
    const other = (look: string, first: boolean) => button(t("Try another account"), look, () => void app.signInAgain(), { "data-first": first });
    return card(...reason(step, now), h("div", { class: "acts" }, ...there?.ended
      ? [button(t("Sign in again"), "btn primary", () => void signIn(() => app.signIn(there.id), state.servers.find(({ id }) => id === there.id)), { "data-first": true }), other("btn", false)]
      : [other("btn primary", true), there && button(t("Open {name}", { name }), "btn", () => openServer(there.id))]));
  }
  const again = !["too-old", "too-new", "off"].includes(step);
  return card(...reason(step, now), h("div", { class: "acts" },
    again && againButton(step, () => void app.signInAgain()), again ? back : button(t("Back"), "btn", () => go(null), { "data-first": true })));
}

function ask(what: "remove" | "sign-out", id: string) {
  asking = { id, what };
  draw();
  document.querySelector<HTMLElement>(".dialog button")?.focus();
}
/** From the account menu of a page. Right after a switch the state can still name the account before, so the question is about the one whose page asked. */
function askSignOut(id: string) {
  if (!mustAnswer()) ask("sign-out", id);
}

/** After the person signed out, or after the server ended the sign-in. */
function signedOut(expired: boolean) {
  const { id = "", name = "", account = "", here } = current() ?? {};
  if (here) return card(glyph("key-round", "warn"), h("h1", {}, t("Sign in to your library again")),
    h("p", {}, t("The library doesn’t know this app any more. Signing in starts the library again, and your page stays as it is.")),
    h("div", { class: "acts" }, mainButton(t("Sign in"), () => void tryAgain())));
  return card(...expired
    ? [glyph("key-round", "warn"), h("h1", {}, t("Sign in to {name} again", { name })),
      h("p", {}, t("Your session as {account} has expired. The account stays in the menu, and your settings are kept.", { account }))]
    : [glyph("log-out"), h("h1", {}, t("Signed out of {name}", { name })),
      h("p", {}, t("{account} stays in the menu. The artifacts stay on the server.", { account }))],
  h("div", { class: "acts" }, signInButton(), button(t("Remove"), "btn ghost", () => ask("remove", id))));
}

const pick = (drawing: string, label: string, about: string, click: () => void, first = false) => h("button", { type: "button", class: "pick", "data-first": first, click }, icon(drawing, 18),
  h("span", {}, h("b", {}, label), h("small", {}, about)), icon("chevron-right"));

/** What the main process has last said about the library's folder and the login. */
let facts: LibraryFacts | null = null;
/** The person has turned on the opening at login, and it was still off after that. */
let refused = false;
/** How the command of the app was at the last look. */
let command: CommandLine | null = null;
async function learn(turnedOn = false) {
  facts = await app.library();
  command = await app.commandLine();
  refused = facts?.login === "off" && (refused || turnedOn);
  // A form keeps what was typed in it.
  if (screen !== "add") draw();
}
const size = (bytes: number) => bytes >= 1e9 ? t("{size} GB", { size: (bytes / 1e9).toFixed(1).replace(".0", "") }) : t("{size} MB", { size: Math.round(bytes / 1e6) });

/** The library on this computer in Settings. */
function librarySection({ id, name }: Account) {
  const now = state.here ?? { is: "off" as const };
  const [title, about] = now.is === "running" ? [t("The library is running"), t("Since {time}", { time: moment(now.since) })]
    : now.is === "starting" ? now.slow === "stop" ? stillStops : [t("The library is starting…"), now.slow ? tooLong : t("This usually takes a few seconds.")]
    : now.is === "stopped" ? [ran(now.reason) ? t("The library stopped at {time}", { time: moment(now.at) }) : t("The library is not running"), reasons[now.reason]]
    : facts?.folder ? [t("The library is not running"), t("It starts when you open it.")] : [t("No library yet"), t("Open it to set it up.")];
  const row = (key: string, title: Child, about: Child, ...rest: Child[]) => h("div", { class: "row", "data-id": key }, h("div", { class: "main wrap whole" }, h("b", {}, title), h("small", {}, about)), ...rest);
  const { login, folder, used, free } = facts ?? {};
  const space = [used !== undefined && t("{size} used", { size: used < 1e6 ? t("Less than 1 MB") : size(used) }), free !== undefined && t("{size} free on this disk", { size: size(free) })];
  return h("section", {}, h("div", { class: "sec" }, h("div", {}, h("h2", {}, name), h("p", {}, t("Your library on this computer. It works without a server and without internet.")))),
    h("div", { class: "rows" },
      row(id, h("span", {}, h("i", { class: "light " + now.is, "aria-hidden": "true" }), title), about,
        (folder || now.is === "stopped") && button(t("Show log"), "btn sm", () => void app.showLog(), { "data-first": true }),
        now.is === "off" ? button(t("Open"), "btn sm", () => openServer(id), { "aria-label": t("Open {name}", { name }), "data-first": true })
          : button(t("Restart"), now.is === "stopped" && !needsApp(now.reason) ? "btn sm primary" : "btn sm", () => void app.restart(), { disabled: now.is === "starting" && now.slow !== "start" })),
      folder && row("folder", folder, space.filter(Boolean).join(", "), button(state.mac ? t("Show in Finder") : t("Show in folder"), "btn sm", () => void app.showFolder())),
      state.mac && row("login", t("Open Reslope when you log in"), login === "approval" ? t("macOS asks for your approval first.") : refused ? t("macOS has not allowed this. Look under Login Items in System Settings.")
        : t("The library runs while Reslope runs. Closing the window keeps it running, quitting stops it."),
      login === "approval" && button(t("Open System Settings"), "btn sm", () => void app.approveLogin()),
      h("button", { type: "button", class: "sw", role: "switch", "aria-checked": String(!!login && login !== "off"), "aria-label": t("Open Reslope when you log in"), disabled: !login || login === "off" && !folder,
        click: () => void app.openAtLogin(login === "off").then(() => learn(login === "off")) }))),
    folder && h("p", { class: "note" }, t("Include the data folder in your backups. Quit Reslope before you copy it by hand.")));
}

/** The agent that Settings shows, and one that is just being connected or disconnected. */
let chosen: Agent = "claude", changing: Agent | null = null;
const spins = (label: string, now: boolean): Child[] => [now && icon("loader-circle", 14, "spin"), label];
async function change(agent: Agent, on: boolean) {
  if (changing) return;
  changing = agent;
  draw();
  const name = agents[agent], done = await (on ? app.connectAgent(agent) : app.disconnectAgent(agent)).then(() => true, () => false);
  changing = null;
  await learn();
  if (!done) tell(on ? t("{name} could not be connected. Check that the library is running, then try again.", { name }) : t("{name} is still connected, because the library did not answer. Try again when it is running.", { name }));
  // The button that was pressed is gone.
  else if (on && document.activeElement === document.body) document.querySelector<HTMLElement>("#copy")?.focus();
}

/** The agents that may use the library on this computer. */
function agentsSection(connected: Access[]) {
  const runs = state.here?.is === "running", access = connected.find(({ agent }) => agent === chosen), name = agents[chosen];
  const where = { claude: t("Run this in a terminal."), codex: t("Run this in a terminal."), cursor: t("Add this to ~/.cursor/mcp.json.") }[chosen];
  return h("section", {}, h("div", { class: "sec" }, h("div", {}, h("h2", {}, t("Connect an agent")), h("p", {}, state.mac ? t("A connected agent has full access to your library on this Mac. It can read, change and delete everything in it.")
    : t("A connected agent has full access to your library on this computer. It can read, change and delete everything in it.")))),
  connected.length > 0 && h("div", { class: "rows" }, ...connected.map(({ agent, since, used }) => h("div", { class: "row", "data-id": "agent-" + agent },
    h("div", { class: "main wrap whole" }, h("b", {}, agents[agent]), h("small", {}, since === undefined ? t("Connected") : [t("Connected {time}", { time: moment(since) }), used === undefined ? t("never used") : t("last used {time}", { time: moment(used) })].join(", "))),
    button(spins(t("Disconnect"), changing === agent), "btn sm", () => void change(agent, false), { "aria-disabled": changing && "true", "aria-label": t("Disconnect {name}", { name: agents[agent] }) })))),
  h("div", { class: "seg", role: "group", "aria-label": t("Agent") }, ...names.map(agent => button(agents[agent], "", () => { chosen = agent; draw(); }, { "aria-pressed": String(agent === chosen) }))),
  ...access ? [h("p", { class: "note" }, where), h("div", { class: "code" }, h("pre", {}, access.text), button(icon("copy"), "btn ghost icon", () => void app.copyForAgent(chosen).then(() => tell(t("Copied"))), { id: "copy", "aria-label": t("Copy") })),
    h("div", { class: "msg" }, icon("info"), h("div", {}, h("b", {}, t("Reslope has to be running")), h("span", {}, state.mac ? t("The window can be closed. If you move the app to another folder, copy this again.")
      : t("Keep Reslope open. You can minimize the window. If you move the app to another folder, copy this again."))))]
    : [h("div", { class: "acts" }, button(spins(t("Connect {name}", { name }), changing === chosen), "btn", () => void change(chosen, true), { "aria-disabled": changing && "true", disabled: !runs })), !runs && h("p", { class: "note" }, t("Open your library first."))]);
}

async function showAgents() {
  go("servers");
  const mine = turn;
  if (!facts?.agents) await learn();
  const chosen = document.querySelector<HTMLElement>(".seg [aria-pressed=true]");
  if (mine !== turn || !chosen) return;
  chosen.focus({ preventScroll: true });
  chosen.closest("section")!.scrollIntoView();
}

/** With the other reasons it did not run, so there is no time to tell. */
const ran = (reason: Reason) => !["in-use", "newer", "parts", "no-room", "no-copy", "linked", "put-back"].includes(reason);

/** A restart alone ends the same way, so it is not the first thing to do. */
const needsApp = (reason: Reason) => reason === "newer" || reason === "parts";
const tooLong = t("This takes longer than usual. The log says what it is doing."), stillStops = [t("The library is still stopping"), t("After that, it starts again.")];

/** The library on this computer while it does not run. */
function hereScreen() {
  const now = state.here;
  if (now?.is === "stopped") {
    const time = clock(now.at), { reason, restarts, before } = now, log = button(t("Show log"), "btn", () => void app.showLog());
    if (reason === "no-room" || reason === "no-copy" || reason === "linked") return card(glyph("copy", "warn"), h("h1", { "data-say": true }, t("Your library is not open yet")), h("p", { "data-say": true }, reasons[reason]),
      h("div", { class: "msg" }, icon("info"), h("div", {}, h("b", {}, t("The copy is your way back")), h("span", {}, (reason === "no-room" && facts?.free !== undefined ? t("This disk has {free} left.", { free: size(facts.free) }) + " " : "")
        + t("Without a copy, you cannot go back to the version before if this one has a problem with your library.")))),
      h("div", { class: "acts" }, mainButton(t("Try again"), () => void tryAgain()), button(t("Open without a copy"), "btn", () => void app.startWith("no-copy")), log));
    if (reason === "put-back") return card(glyph("rotate-ccw-clock"), h("h1", { "data-say": true }, t("Your library is as before the update")), h("p", { "data-say": true }, before ? t("To open it, install version {version} of the app again.", { version: before }) : t("To open it, install the version from before the update again.")),
      h("div", { class: "acts" }, mainButton(t("Get that version"), () => void app.getVersionBefore()), button(t("Try this version again"), "btn", () => void app.restart())));
    const when = ran(reason) && t("The last of {count} restarts failed at {time}.", { time, count: restarts }), why = reasons[reason];
    return card(glyph("triangle-alert", "danger"), h("h1", { "data-say": true }, reason === "disk-full" ? t("Your library stopped") : t("Your library could not start")),
      h("p", { "data-say": true }, [...reason === "failed" ? [when, why] : [why, when], facts?.folder && t("Your library is still in the data folder.")].filter(Boolean).join(" ")),
      h("div", { class: "acts" }, mainButton(t("Restart"), () => void tryAgain(), false, needsApp(reason) ? "btn" : undefined), log, facts?.folder && button(t("Show data folder"), "btn ghost", () => void app.showFolder())),
      before !== undefined && (reason === "failed" || reason === "newer") && h("div", { class: "msg" }, icon("rotate-ccw-clock"), h("div", {}, h("b", {}, t("You can go back to before the update")),
        h("span", {}, t("The app has a copy of the database from then, and nothing you made is missing in it. The version from before the update can open it.")),
        button(t("Put the copy back"), "btn sm", () => void app.startWith("put-back")))),
      reason === "disk-full" && h("div", { class: "msg" }, icon("info"), h("div", {}, h("b", {}, t("Free some space before you restart")), h("span", {}, (facts?.free !== undefined ? t("This disk has {free} left.", { free: size(facts.free) }) + " " : "") + t("Nothing can be saved in the library until it runs.")))));
  }
  const { first = false, step = "folder", restart = 0, slow } = now?.is === "starting" ? now : {}, showLog = button(t("Show log"), "btn", () => void app.showLog());
  if (slow === "stop") return card(glyph("laptop"), h("h1", { "data-say": true }, stillStops[0]), h("p", { "data-say": true }, stillStops[1]), h("div", { class: "acts" }, showLog));
  const steps = [
    ["folder", step === "folder" ? first ? t("Creating the data folder") : t("Looking for the data folder") : first ? t("Data folder created") : t("Data folder found")],
    ...step === "copy" ? [["copy", t("Copying the database before the update")]] : [],
    ["database", first ? t("Creating the database") : t("Starting the database")],
    ["library", t("Opening the library")],
  ], at = steps.findIndex(([name]) => name === step);
  return card(glyph("laptop"), h("h1", {}, first ? t("Setting up your library") : restart ? t("Restarting your library") : t("Starting your library")),
    first ? h("p", {}, state.mac ? t("Reslope keeps a library on this Mac. It works without a server and without internet.") : t("Reslope keeps a library on this computer. It works without a server and without internet."))
      : restart ? h("p", {}, t("It stopped by itself. This is restart {count} of 3.", { count: restart }))
      : state.servers.length > 1 && h("p", {}, t("Your servers are ready to use meanwhile.")),
    h("ul", { class: "steps" }, ...steps.map(([, label], index) =>
      h("li", { class: index < at ? "ok" : index > at ? "todo" : "", "aria-current": index === at && "step", "data-say": index === at }, index < at ? icon("check") : index > at ? icon("circle") : icon("loader-circle", 16, "spin"), label))),
    slow && h("p", { "data-say": true }, tooLong),
    slow && h("div", { class: "acts" }, showLog, button(t("Restart"), "btn", () => void app.restart())));
}
const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** With the day, unless it is today. */
const moment = (time: number) => new Date(time).toDateString() === new Date().toDateString() ? clock(time) : new Date(time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** Newer versions of the app in Settings. */
function updatesSection(updates: Updates) {
  const { on, version } = updates, busy = updates.is === "looking" || updates.is === "loading";
  const about = updates.is === "looking" ? t("Looking for a newer version…") : updates.is === "newest" ? t("No newer version at {time}", { time: moment(updates.at) })
    : updates.is === "silent" ? t("Could not look for a newer version at {time}", { time: moment(updates.at) }) : updates.is === "loading" ? t("Downloading version {version}. After the download, it is installed when you quit the app.", { version: updates.next })
    : updates.is === "failed" ? t("Version {version} could not be downloaded.", { version: updates.next }) : updates.is === "ready" ? t("Version {version} is ready. It is installed when you quit the app.", { version: updates.next })
    : updates.is === "found" ? (state.mac ? t("There is version {version}. To let the app update itself, move it to the Applications folder.", { version: updates.next }) : t("There is version {version}. Install it over this one.", { version: updates.next })) : "";
  const get = (updates.is === "found" || updates.is === "failed") && button(t("Get version {version}", { version: updates.next }), "btn sm primary", () => void app.getUpdate(), { id: "update" });
  const act = updates.is === "ready" ? button(t("Restart to update"), "btn sm primary", () => void app.getUpdate(), { id: "update" })
    // A press while the app looks or downloads does nothing. `disabled` would take the keyboard away from it.
    : updates.is !== "found" && button(spins(t("Look now"), busy), "btn sm", () => void app.lookForUpdate(), { "aria-disabled": busy && "true" });
  return h("section", {}, h("div", { class: "sec" }, h("div", {}, h("h2", {}, t("Updates")))),
    h("div", { class: "rows" },
      h("div", { class: "row", "data-id": "version" }, h("div", { class: "main wrap whole" }, h("b", {}, t("Version {version}", { version })), about && h("small", { role: "status" }, about)), act, get),
      h("div", { class: "row", "data-id": "look" }, h("div", { class: "main wrap whole" }, h("b", {}, t("Look for updates")), h("small", {}, (state.mac ? t("At its start and once a day, the app asks GitHub for the newest version and downloads it.") : t("At its start and once a day, the app asks GitHub for the newest version."))
        + " " + t("GitHub sees your internet address, but nothing about your servers."))),
        h("button", { type: "button", class: "sw", role: "switch", "aria-checked": String(on), "aria-label": t("Look for updates"), click: () => void app.lookByItself(!on) }))));
}

/** The command `reslope` in Settings. */
function commandSection(now: CommandLine) {
  const about = now.is === "off" ? t("Agents and you can run reslope in a terminal.")
    : now.is === "other" ? now.version ? t("You have version {version} at {path} already. The app leaves it as it is.", { version: now.version, path: now.path }) : t("You have one at {path} already. The app leaves it as it is.", { path: now.path })
    : now.found ? t("New terminals find it at {path}.", { path: now.path }) : t("It is at {path}, where terminals do not look. macOS asks for a password to put it where they do.", { path: now.path });
  const turn = (act: () => Promise<void>) => void act().then(() => learn(), () => learn().then(() => tell(t("The command could not be changed."))));
  return h("section", {}, h("div", { class: "sec" }, h("div", {}, h("h2", {}, t("Command line")))),
    h("div", { class: "rows" }, h("div", { class: "row", "data-id": "command" }, h("div", { class: "main wrap whole" }, h("b", {}, t("The command reslope")), h("small", {}, about)),
      now.is === "on" && !now.found && button(t("Ask macOS"), "btn sm", () => turn(() => app.shareCommandLine())),
      now.is !== "other" && !(now.is === "on" && now.fixed) && h("button", { type: "button", class: "sw", role: "switch", "aria-checked": String(now.is === "on"), "aria-label": t("The command reslope"), click: () => turn(() => app.turnCommandLine(now.is === "off")) }))));
}

const screens = {
  here: hereScreen,
  welcome: () => card(h("h1", {}, t("Welcome to Reslope")), h("p", {}, state.here ? t("Keep a library on this computer, or add a server to see your team’s work.") : t("Add a server to see your team’s work.")),
    state.damaged && h("div", { class: "msg warn" }, icon("circle-alert"), h("span", {}, t("Your list of servers was damaged, so the app set it aside and started a new one. Add your servers again."))),
    h("div", { class: "rows clip" }, pick("server", t("Add a server"), t("Enter your server address"), () => go("add"), true),
      ...state.servers.filter(({ here }) => here).map(({ id, name }) => pick("laptop", name, t("Works without a server and without internet"), () => openServer(id))))),
  add: addScreen,
  "sign-in": signInScreen,
  // Nothing to press. It appears only when the page takes a while.
  loading: () => h("main", { class: "center" }, h("div", { class: "wait", role: "status" }, h("span", { class: "said" }, t("Loading…")), ...[1, 2, 3].map(() => h("div", {}, h("i"), h("i"))))),
  ended: () => card(glyph("circle-alert", "warn"), h("h1", {}, t("This page stopped working.")), h("p", {}, current()?.here ? t("This can happen when the computer runs out of memory. Your library isn’t affected.") : t("This can happen when the computer runs out of memory. The server isn’t affected.")),
    h("div", { class: "acts" }, retryButton(t("Reload page")))),
  down: () => card(...state.status ? [glyph("circle-alert", "warn"), h("h1", {}, errorTitle(current()?.address ?? "", state.status)), h("p", {}, errorText)]
    : [glyph("cloud-off", "warn"), h("h1", {}, current()?.here ? t("The library doesn’t answer.") : t("This server can’t be reached.")), h("p", {}, t("Nothing here can be read until it’s back."))],
    h("div", { class: "acts" }, retryButton(t("Try again")), current()?.here && button(t("Show log"), "btn", () => void app.showLog()))),
  "signed-out": () => signedOut(false),
  expired: () => signedOut(true),
  busy: () => stopped("busy"),
  "too-old": () => stopped("too-old"),
  "too-new": () => stopped("too-new"),
  storage: () => stopped("storage"),
  servers: () => h("main", { class: "page" }, h("div", { class: "head" }, h("h1", {}, t("Settings"))),
    h("div", { class: "scroll" }, h("div", { class: "col" }, ...state.servers.filter(({ here }) => here).map(librarySection), facts?.agents && agentsSection(facts.agents),
      h("div", { class: "sec" }, h("div", {}, h("h2", {}, t("Servers")), h("p", {}, state.mac ? t("Each account has its own browser session. Sign-ins are kept in the macOS keychain.")
        : t("Each account has its own browser session. Sign-ins are kept in this computer’s password store."))),
        h("button", { type: "button", class: "btn", "data-first": true, click: () => go("add") }, icon("plus"), t("Add server"))),
      ...Map.groupBy(state.servers.filter(({ here }) => !here), ({ address }) => address).values().map(serverSection), command && commandSection(command), state.updates && updatesSection(state.updates)))),
};

/** A server with its accounts. */
function serverSection(accounts: Account[]) {
  const [first] = accounts, { id, name, address } = first;
  return h("section", {}, h("div", { class: "sec" }, who(first), h("div", {}, h("h3", {}, name), h("p", {}, address)),
    h("button", { type: "button", class: "btn sm", "aria-label": t("Add account on {address}", { address }), click: () => void signIn(() => app.addAccount(id), first, true) }, icon("user-plus"), t("Add account"))),
  h("div", { class: "rows" }, ...accounts.map(entry => {
    const { id, account, title, signedIn, saved } = entry;
    const person = signedIn !== undefined, who = account ?? t("No account");
    const about = person ? signedIn ? t("Signed in") : entry.expired ? t("Session expired") : t("Signed out") : saved ? "" : t("Until you quit");
    const act = (label: string, look: string, named: string, click: () => void) => button(label, look + " sm", click, { "aria-label": named });
    return h("div", { class: "row", "data-id": id }, h("i", { class: "who", "aria-hidden": "true" }, person ? [...who][0].toUpperCase() : icon("server", 14)),
      h("div", { class: "main wrap" }, h("b", {}, ...breakable(who)), about && h("small", {}, about)),
      person && !signedIn ? act(t("Sign in"), "btn", t("Sign in to {name}", { name: title }), () => void signIn(() => app.signIn(id), entry)) : act(t("Open"), "btn", t("Open {name}", { name: title }), () => openServer(id)),
      signedIn && act(t("Sign out"), "btn ghost", t("Sign out of {name}", { name: title }), () => ask("sign-out", id)),
      button(icon("trash"), "btn ghost icon", () => ask("remove", id), { "aria-label": t("Remove {name}", { name: title }) }));
  })));
}

/** The reader when the mouse went down. Before the click is there, the page's menu closes by itself, and another page can come. */
let atPress: State["reader"];
function pressReader(act: ReaderAct, on: boolean, reader = state.reader) {
  if (!reader) return;
  if (act === "back") closeMove();
  void app.readerAct(act, on, Math.round(document.querySelector(".group")?.getBoundingClientRect().left ?? 0), reader.at);
}
const readerButton = (act: ReaderAct, label: string, icons: string[], more = {}) => h("button", { type: "button", class: "tall", id: act, "aria-label": label, title: label, ...more,
  click: event => {
    const reader = (event as MouseEvent).detail ? atPress : state.reader;
    pressReader(act, reader?.said?.open !== act, reader);
  } }, ...icons.map(name => icon(name, 18)));
const readerWords = { older: t("Older version"), draft: t("Draft"), retired: t("Retired") };
/** As the interface says it about an artifact of the library on this computer, in `apps/web/src/desktop/moves.tsx`. Nothing while both are the same. */
function aboutCopies({ server, state = "same", move, n, total = 1 }: Word): Child {
  if (n) return move === "first-get" || move === "get" || move === "take" ? t("Getting…") : total > 1 ? t("Sending {n} of {total}", { n, total }) : t("Sending…");
  const text = { same: "", "not-sent": t("Changes not sent"), "newer-there": t("Newer on {server}", { server }), "both-changed": t("Changed on both"), "unknown-here": t("Changed on both"), "gone-there": t("Not found on {server}", { server }) }[state];
  return text && h("span", { class: state !== "not-sent" && state !== "newer-there" && "alert" }, text);
}

/** A server supplies only a path, never an image or markup. */
function serverMark({ color = BRAND_COLOR, mark: path }: InstanceLook) {
  const mark = path ?? BRAND_MARK;
  const tile = h("i", { class: "who", "aria-hidden": "true", "data-mark": true });
  tile.style.setProperty("--server-accent", markColor(color));
  const drawing = svg("svg", { viewBox: "0 0 24 24", width: "16", height: "16" });
  for (const part of typeof mark === "string" ? [{ path: mark, color: "currentColor" }] : mark) {
    drawing.append(svg("path", { d: part.path, fill: part.color }));
  }
  tile.append(drawing);
  return tile;
}

/** A server without a look of its own has the mark of Reslope. */
const who = ({ here, look }: Account) => here ? h("i", { class: "who", "aria-hidden": "true", "data-here": true }, icon("laptop", 14)) : serverMark(look ?? {});
/** The server and its menu are in the sidebar. Without one the bar has nothing about them, except a sign on the button that opens it. */
const away = () => Boolean(state.reader || state.rail === "closed");
/** The version that waits, if there is one. */
const updated = () => state.updates?.is === "ready" || state.updates?.is === "found" ? state.updates.next : undefined;
function toUpdate() {
  go("servers");
  document.querySelector<HTMLElement>("#update")?.focus();
}

/** Whose library is on the screen. A click goes to the next account, and with Shift to the one before. */
function roundMark(server: Account) {
  const list = state.servers, at = list.findIndex(({ current }) => current), beside = (step: number) => list.at((at + step) % list.length)!, alone = list.length < 2;
  return h("button", { type: "button", class: "tall", id: "account", disabled: alone, "aria-hidden": alone && "true", "aria-label": t("Next account"),
    title: !alone && t("Next account: {name}", { name: beside(1).title }) + (list.length > 2 ? "\n" + t("With Shift: {name}", { name: beside(-1).title }) : ""),
    click: event => openServer(beside((event as MouseEvent).shiftKey ? -1 : 1).id) },
  who(server));
}

const sidebarTitle = () => t("Show or hide the sidebar") + (state.mac ? "  ⌘\\" : "  Ctrl+\\");
function strip() {
  const server = current();
  if (!server && state.trouble === "loading") return h("header", { class: "strip" });
  if (screen) {
    return h("header", { class: "strip" }, h("button", { type: "button", class: "back", click: () => go(null) }, icon("arrow-left", 14),
      h("span", {}, !server ? t("Back") : server.here ? t("Back to the library") : t("Back to {name}", { name: server.name }))));
  }
  // Two servers can have the same name, and then only the address tells them apart.
  const namesakes = !server ? [] : state.servers.filter(({ name, address }) => name === server.name && address !== server.address).map(({ address }) => address);
  const address = server && (namesakes.length ? h("span", { class: "twin", "data-end": differsAtEnd(server.address, namesakes) }, h("bdi", {}, server.address)) : !server.account && server.address !== server.name && h("span", {}, server.address));
  const { reader } = state, shows = !away();
  // Above an artifact the dots are for what can be done with it.
  return h("header", { class: "strip" },
    (!reader || state.sidebar) && button([icon("panel-left", 18), !shows && h("i", { class: "marks" })], "tall", () => void app.toggleSidebar(), { id: "sidebar", "aria-label": t("Show or hide the sidebar"), title: sidebarTitle() }),
    reader && readerButton("back", t("Back"), ["chevron-left"]),
    ...shows ? [server && roundMark(server), h("button", { type: "button", class: "switch", "aria-haspopup": "menu", "aria-expanded": String(menu), click: () => toggleMenu(!menu) },
    h("b", {}, server?.name ?? t("No server yet")), address, server?.account && server.account !== server.name && h("span", {}, server.account), h("i", { class: "marks" }), icon("ellipsis", 16))] : [],
    ...reader ? [h("bdi", { class: "name" }), h("span", { class: "about" }), h("i", { class: "tab" }), h("div", { class: "group", role: "group", "aria-label": t("Artifact actions") }, readerButton("comments", t("Comments"), ["message-circle"]), readerButton("share", t("Share"), ["share"], { "aria-haspopup": "dialog" }), readerButton("full", t("Full screen"), ["maximize-2"]),
      readerButton("more", t("More"), ["ellipsis", "chevron-down"], { "aria-haspopup": "menu" }))] : [],
    !!updated() && shows && h("button", { type: "button", class: "btn ghost sm", id: "news", title: t("There is version {version}", { version: updated()! }), click: toUpdate }, icon("circle-arrow-up"), t("Update")));
}

/** For the tooltip, because the strip and the menu cut off what is too long. */
const inFull = ({ name, address, account }: Account) => [name, address !== name && address, account].filter(Boolean).join(" · ");
/** What an account wants to tell the person: that it needs them, or what is unread. The last two are about the library on this computer, and only the menu has them. */
type News = "alert" | "unread" | "busy" | "off";
function news({ signedIn, expired, unread, here }: Account): [kind: News, text: string] | null {
  if (here && state.here?.is === "stopped") return ["alert", t("Stopped at {time}", { time: clock(state.here.at) })];
  if (here && state.here?.is === "starting") return ["busy", t("Starting")];
  if (here && state.here?.is === "off") return ["off", t("Not running")];
  if (signedIn === false) return ["alert", expired ? t("Session expired") : t("Signed out")];
  if (!unread?.count) return null;
  const { count, more } = unread;
  return ["unread", count === 1 && !more ? t("1 unread mention or reply") : t("{count} unread mentions and replies", { count: more ? count + "+" : count })];
}
const mark = (kind: News) => kind === "off" ? null : kind === "busy" ? icon("loader-circle", 13) : kind === "alert" ? icon("triangle-alert", 13, "alert") : h("i", { class: "dot" });
/** A long account goes on in the next line at its "@". */
const breakable = (account: string): Child[] => account.split(/(?=@)/).flatMap((part, index) => index ? [h("wbr"), part] : [part]);

function switcher() {
  const key = state.mac ? "⌘" : "Ctrl+";
  const item = (name: string, label: string, click: () => void, hint?: string) =>
    h("button", { type: "button", role: "menuitem", click }, icon(name), h("span", {}, label), hint && h("kbd", {}, hint));
  return h("div", { class: "menu", role: "menu", "aria-label": t("Servers"), keydown: moveInMenu },
    ...state.servers.flatMap((server, index, list) => {
      const { id, name, address, account, title, shared, current } = server;
      const twin = list.some(other => other.name === name && other.address !== address), about = address !== name && h("small", { class: twin && "whole" }, address);
      return [
        // A server with several accounts stands once above them.
        shared && list[index - 1]?.address !== address && h("div", { class: "server", role: "presentation" }, who(server), h("b", {}, name), about),
        h("button", { type: "button", class: shared ? "conn under" : "conn", role: "menuitemradio", "data-id": id, "aria-checked": String(current), "aria-label": shared && title, title: inFull(server),
          click: () => openServer(id) },
        !shared && who(server), h("span", { class: "what" }, h("span", { class: "line" }, ...shared ? [h("span", {}, ...breakable(account ?? address))] : [h("b", {}, name), about]), h("i", { class: "news" })),
        current ? icon("check", 16, "on") : index < 9 && h("kbd", {}, key + (index + 1))),
      ];
    }),
    state.servers.length > 0 && h("hr"),
    item("plus", t("Add server"), () => go("add")), item("settings", t("Settings"), () => go("servers"), key + ","),
    // macOS shows it at the top of the screen.
    !state.mac && item("ellipsis", t("All commands"), () => { toggleMenu(false); void app.openMenu(); }, "F10"));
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

function dialog() {
  const server = state.servers.find(({ id }) => id === asking?.id);
  if (!asking || !server) return null;
  const { id, name, address, account, shared, signedIn } = server, { what } = asking, out = what === "sign-out", person = signedIn !== undefined;
  const close = () => {
    asking = null;
    draw();
    // Asked in Settings, or on the screen of a signed-out account.
    document.querySelector<HTMLElement>(screen ? `[data-id="${id}"] ${out ? ".btn.ghost" : ".icon"}` : "main .btn.ghost")?.focus();
  };
  const point = (drawing: string, text: string) => h("li", {}, icon(drawing), text);
  return h("div", { class: "scrim", click: event => { if (event.target === event.currentTarget) close(); } }, h("div", { class: "dialog", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "asks" },
    h("div", { class: "body" }, h("h2", { id: "asks" }, out ? t("Sign out of {name}?", { name }) : person ? t("Remove this {name} account?", { name }) : t("Remove {name}?", { name })),
      h("p", { class: "lead" }, ...person && account ? breakable(account) : [address]), person && h("p", { class: "lead" }, address),
      h("ul", {}, point("server", t("The artifacts stay on the server.")),
        out ? point("users", t("The account stays in the menu."))
          : point("trash", person ? t("What this app stored for this account on this computer is removed too, such as your sign-in and cookies.")
            : t("What this app stored for this server on this computer is removed too, such as your sign-in and cookies.")),
        out && point("trash", t("Unsent comments, pins and folders kept here are deleted.")),
        !out && person && point("users", shared ? t("Your other accounts stay.") : t("It is the only account on {name} here, so the server leaves the app too.", { name })))),
    h("div", { class: "acts" }, button(t("Cancel"), "btn", close), button(out ? t("Sign out") : t("Remove"), out ? "btn primary" : "btn danger", () => {
      close();
      void (out ? app.signOut(id) : app.remove(id));
    }))));
}

/** Before something unfinished is lost. `Escape` and a click beside it are Cancel, as in every question. */
function askLeaving(what: Leaving) {
  menu = false;
  asking = null;
  leaving = what;
  draw();
  document.querySelector<HTMLElement>(".dialog button")?.focus();
}
function leavingDialog() {
  const close = () => {
    leaving = null;
    draw();
    if (screen) focusFirst();
  };
  const { what, from } = leaving!;
  // A shortcut can replace a page behind the visible reader. Name the
  // affected account without disclosing anything about its unfinished page.
  const other = what === "leave" && state.servers.find(server => !server.current && from.includes(server.id));
  const [title, loses, go] = other ? [
    t("Discard unfinished work?"),
    t("Opening the shortcut will discard an unfinished edit or upload in {account}.", { account: other.title }),
    t("Discard and open"),
  ] : {
    leave: [t("Leave this page?"), t("Something on it is not finished, such as a title or an upload. It is lost when you leave."), t("Leave")],
    reload: [t("Reload this page?"), t("Something on it is not finished, such as a title or an upload. It is lost when the page reloads."), t("Reload")],
    quit: [t("Quit Reslope?"), t("Something is not finished, such as a title or an upload. It is lost when the app quits."), t("Quit")],
  }[what];
  return h("div", { class: "scrim", click: event => { if (event.target === event.currentTarget) close(); } }, h("div", { class: "dialog", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "leaves", "aria-describedby": "loses" },
    h("div", { class: "body" }, h("h2", { id: "leaves" }, title), h("p", { class: "lead", id: "loses" }, loses),
      what === "quit" && h("ul", {}, ...state.servers.filter(({ id }) => from.includes(id)).map(({ name, address, account }) => h("li", {}, icon("server"), [name, account ?? address].join(" · "))))),
    h("div", { class: "acts" }, button(t("Cancel"), "btn", close), button(go, "btn danger", () => {
      // First, because a question that goes away without it means that the person stays.
      void app.leave(what, true);
      asked = undefined;
      close();
    }))));
}

/** The dialog looks the same for a later link, so its buttons stay. They mean the link of that moment. */
function openWith(id: string) {
  if (!link || Date.now() < tooEarly) return;
  const { address } = link;
  link = null;
  draw();
  void app.openLink(address, id);
}
/** More than one account can open the link from the browser. */
function linkDialog({ server, accounts }: Offer) {
  const close = () => { link = null; draw(); }, host = server.replace(/^https:\/\//, ""), places = accounts.flatMap(id => state.servers.find(server => server.id === id) ?? []);
  return h("div", { class: "scrim move", click: event => { if (event.target === event.currentTarget) close(); } }, h("div", { class: "dialog", role: "dialog", "aria-labelledby": "opens" },
    h("header", {}, h("h2", { id: "opens", ...onTitle }, t("Open with")), button(icon("x"), "btn ghost icon", close, { "aria-label": t("Close") })),
    h("div", { class: "body" }, h("p", {}, t("A link in your browser leads to an artifact on {address}. Which account do you want to use?", { address: host })),
      h("div", { class: "rows clip" }, ...places.map(({ id, name, account = host, signedIn }) => h("button", { type: "button", class: "pick", "data-id": id, "data-early": true, click: () => openWith(id) },
        h("span", {}, h("b", {}, name), h("small", {}, signedIn === false ? t("{account} · Signed out", { account }) : account)), icon("chevron-right")))))));
}

const focusFirst = (how?: FocusOptions) => document.querySelector<HTMLElement>("[data-first]")?.focus(how);
/** What the reader's buttons can do now, and what they say. */
function markReader(within: ParentNode) {
  const group = within.querySelector<HTMLElement>(".group"), { said, silent, copies } = state.reader ?? {};
  if (!group) return;
  const [comments, share, full, more] = [...group.children] as HTMLButtonElement[];
  group.hidden = !said;
  const name = within.querySelector<HTMLElement>(".name")!;
  if (name.textContent !== (said?.title ?? "")) name.textContent = name.title = said?.title ?? "";
  if (!said) return within.querySelector(".about")!.replaceChildren();
  const off = silent || said.open === "dialog" || mustAnswer(), { open, unread = 0, ready } = said.comments ?? {};
  comments.hidden = !said.comments;
  share.hidden = !said.share;
  more.hidden = said.more === false;
  comments.disabled = off || !ready;
  share.disabled = full.disabled = more.disabled = off;
  comments.ariaExpanded = String(said.open === "comments");
  share.ariaExpanded = String(said.open === "share");
  more.ariaExpanded = String(said.open === "more");
  comments.title = comments.ariaLabel = [t("Comments"), [open != null && t("{n} open", { n: open }), unread && t("{n} unread", { n: unread })].filter(Boolean).join(", ")].filter(Boolean).join(". ");
  const news = unread > 99 ? "99+" : String(unread || ""), badge = comments.querySelector(".badge");
  if (news !== (badge?.textContent ?? "")) {
    badge?.remove();
    if (news) comments.append(h("i", { class: "badge" }, news));
  }
  const words = [said.word && readerWords[said.word], copies && aboutCopies(copies)].filter(Boolean) as Child[];
  // The first part is empty, so that the words go to a second line, which nobody sees, when they do not fit.
  const about = h("span", {}, ...words.length ? [h("i"), h("span", {}, ...words.flatMap((word, index) => index ? [" · ", word] : [word]))] : []), box = within.querySelector(".about")!;
  if (box.innerHTML !== about.innerHTML) box.replaceChildren(...about.childNodes);
}
let untilGone: ReturnType<typeof setTimeout> | undefined;
/** The part of the strip above the page's open menu. The page says beforehand when the last of its menu goes, because a message at that moment would come some frames late. */
function markTab(covered: boolean) {
  clearTimeout(untilGone);
  const root = document.documentElement, at = !covered && state.reader?.said?.tab, left = at && at.gone ? at.gone - Date.now() : Infinity;
  // The page can name a slightly later time again when this has just gone. It never comes back with a menu that closes.
  if (at && left > 0 && (!at.gone || root.hasAttribute("data-tab"))) {
    root.toggleAttribute("data-tab", true);
    for (const [part, value] of [["left", at.left + "px"], ["width", at.width + "px"], ["back", tab(state.color)]]) root.style.setProperty("--tab-" + part, value);
    // A timer cannot take every number that a page can say.
    if (left < Infinity) untilGone = setTimeout(() => markTab(covered), Math.min(left, 1000));
  } else if (root.hasAttribute("data-tab")) {
    // The colours of the buttons go at once with it, and do not fade.
    root.toggleAttribute("data-still", true);
    root.removeAttribute("data-tab");
    for (const button of document.querySelectorAll(".group .tall")) void getComputedStyle(button).color;
    root.removeAttribute("data-still");
  }
}
/** The state of the sidebar button and what is new, set in place like the countdown. */
function markNews(within: ParentNode) {
  const sidebar = within.querySelector<HTMLButtonElement>("#sidebar"), name = within.querySelector<HTMLElement>(".switch"), server = current();
  if (sidebar) {
    sidebar.disabled = !state.sidebar;
    sidebar.ariaPressed = String(state.sidebar === "open");
  }
  markReader(within);
  const fill = (box: Element, ...parts: Child[]) => {
    const next = h("i", {}, ...parts);
    if (next.innerHTML !== box.innerHTML) box.replaceChildren(...next.childNodes);
  };
  const marks = within.querySelector(".marks");
  if (marks && server) {
    // The name of the server is above its sidebar, which has the notifications. A closed sidebar has a sign for them too, and for an update.
    const told = state.servers.filter(account => !name || !account.current).map(account => [account.title, ...news(account) ?? []]).filter(([, kind]) => kind === "alert" || kind === "unread");
    const lines = told.map(([title, , text]) => `${title}: ${text}`);
    if (!name && updated()) lines.push(t("There is version {version}", { version: updated()! }));
    (name ?? sidebar!).title = [name ? inFull(server) : sidebarTitle(), ...lines].join("\n");
    // One sign is enough here: the menu says the rest.
    fill(marks, told.some(([, kind]) => kind === "alert") ? mark("alert") : lines.length > 0 && mark("unread"));
  }
  for (const row of within.querySelectorAll<HTMLElement>(".conn")) {
    const account = state.servers.find(({ id }) => id === row.dataset.id), [kind, text] = account && news(account) || [];
    fill(row.querySelector(".news")!, kind && mark(kind), text);
    // A row under its server has a name of its own, which says only whose it is.
    if (account?.shared) row.setAttribute("aria-description", text ?? "");
  }
}
/** Says how the library's start goes. It always stays in place, because a screen reader reads only what changes in an element that it knows. */
const said = h("div", { class: "said", role: "status" });
document.body.append(said);
/** Changes only what is another one in the bar of an artifact. The button of the sidebar comes a moment after the others, and must not take a press from them that has just begun. */
function renewBar(bar: Element, next: Element) {
  bar.toggleAttribute("inert", next.hasAttribute("inert"));
  let at = bar.firstElementChild;
  for (const part of [...next.children]) {
    let same = at;
    while (same && !same.isEqualNode(part)) same = same.nextElementSibling;
    if (!same) {
      bar.insertBefore(part, at);
      continue;
    }
    while (at !== same) {
      const gone = at!;
      at = gone.nextElementSibling;
      gone.remove();
    }
    at = same.nextElementSibling;
  }
  while (at) {
    const gone = at;
    at = gone.nextElementSibling;
    gone.remove();
  }
}
let sheet: CSSStyleSheet | undefined, palette = "";
function showLook({ color, theme }: InstanceLook = {}) {
  const key = (color ?? "") + (theme ?? "");
  if (key === palette) return;
  palette = key;
  if (!sheet) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets.push(sheet);
  }
  sheet.replaceSync(instanceStyles({ color, theme }));
}

let covered = false, drawn: ReturnType<typeof showing> = null, drawnStep: string | undefined, drawnHere: string | undefined;
/** Parts that look the same stay in place, so that a message from the main process does not take a click or the focus away. */
function draw() {
  const name = showing(), asks = dialog() ?? (leaving ? leavingDialog() : linkAsks() ? linkDialog(link!) : state.move ? moveWindow(state.move, { mac: state.mac, act: (act, value = "", state = "", seen = "", here = "") => void app.move(act, value, state, seen, here), close: () => { closeMove(); draw(); }, signIn: signInFor, settings: () => go("servers"), draw }) : null);
  showLook(screen === "sign-in" ? signInLook() : screen ? undefined : current()?.look);
  // Without a screen its place stays, so that the menu keeps its own when a screen comes or goes.
  const under = [strip(), name ? screens[name]() : h("div")];
  // The cards of two servers can look the same, and the buttons of each mean its own server.
  if (!screen) under[1].setAttribute("data-server", current()?.id ?? "");
  // The strip stays in use beside the window about Get and Send. What it opens closes that window.
  if (asks) for (const part of asking || leaving ? under : under.slice(1)) part.setAttribute("inert", "");
  document.documentElement.toggleAttribute("data-mac", state.mac);
  document.documentElement.toggleAttribute("data-full", Boolean(state.reader?.said?.full));
  const { dataset, style } = document.documentElement, rail = !name || name === "loading" ? state.rail : undefined;
  for (const [mark, value] of [["rail", rail], ["slide", rail && state.slide], ["waits", rail && name ? "" : undefined]] as const) {
    if (value === undefined) delete dataset[mark];
    else dataset[mark] = value;
  }
  // Over the material of the window its quiet text is as strong as in the sidebar below it.
  under[0].toggleAttribute("data-on-canvas", rail === "open");
  // The first rows of the page's sidebar are as large as the rest of it, and the signs of the window's buttons keep their size.
  style.setProperty("--zoom", String(state.zoom ?? 1));
  if (state.theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = state.theme;
  // On the strip itself it would make it a new one, without the fade.
  const colors = !name && state.color ? tint(state.color) : null;
  document.documentElement.toggleAttribute("data-tint", !!colors);
  for (const [part, color] of Object.entries(colors ?? {})) document.documentElement.style.setProperty("--tint-" + part, color);
  markTab(!!name);
  const parts = [...under, ...(menu ? [h("div", { class: "away", click: () => toggleMenu(false) }), switcher()] : []), ...(asks ? [asks] : []), ...(toast ? [toastPart() as HTMLElement] : [])];
  countDown();
  // Also in the parts on the screen, which then stay, with the focus and a click that has just begun.
  for (const part of [document, ...parts]) {
    markNews(part);
    markEarly(part);
  }
  /** The same button in a new part. Two servers have the same ones, so the row and the whole name count. */
  const named = (button: Element) => (button.closest<HTMLElement>("[data-id]")?.dataset.id ?? "") + " " + (button.ariaLabel ?? button.textContent);
  const rows = () => [...document.querySelectorAll<HTMLElement>(".row[data-id]")], focused = document.activeElement;
  const top = document.querySelector(".scroll")?.scrollTop ?? 0, at = rows().findIndex(row => row.contains(focused)), id = rows()[at]?.dataset.id;
  const old = [...document.body.children].filter(part => part !== said);
  for (const [index, part] of parts.entries()) {
    if (!old[index]) said.before(part);
    else if (index === 0 && old[0].querySelector(".group") && part.querySelector(".group")) renewBar(old[0], part);
    else if (!old[index].isEqualNode(part)) old[index].replaceWith(part);
  }
  for (const left of old.slice(parts.length)) left.remove();
  const words = [...document.querySelectorAll("[data-say]")].map(({ textContent }) => textContent).join(". ");
  if (said.textContent !== words) said.textContent = words;
  // Settings stays where it was, also when a row changes or goes.
  if (name === "servers" && name === drawn) document.querySelector(".scroll")!.scrollTop = top;
  // And the keyboard goes on at the same button, or in the same row, or in the next one.
  if (name === drawn && focused instanceof HTMLButtonElement && document.activeElement === document.body) {
    const row = at < 0 ? undefined : rows().find(row => row.dataset.id === id) ?? rows().at(Math.min(at, rows().length - 1));
    ([...document.querySelectorAll("button")].find(button => named(button) === named(focused)) ?? row?.querySelector("button"))?.focus({ preventScroll: true });
  }
  if (asked && asked !== leaving?.what) void app.leave(asked, false);
  asked = leaving?.what;
  const cover = menu || !!screen || mustAnswer();
  if (cover !== covered) void app.cover(covered = cover);
  // A screen that comes by itself is ready for Enter.
  const step = name === "sign-in" ? signingIn()?.step : name === "here" ? state.here?.is : undefined;
  if (asks && !asks.contains(document.activeElement) && document.activeElement === document.body) asks.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
  if (!menu && (name !== drawn || step !== drawnStep && document.activeElement === document.body)) focusFirst();
  const learns = (name === "servers" || state.here && name === "here") && (name !== drawn || state.here?.is !== drawnHere);
  drawn = name;
  drawnStep = step;
  drawnHere = state.here?.is;
  if (learns) void learn();
  keepOrGive();
}

// The person can come back from the settings of macOS.
addEventListener("focus", () => { if (screen === "servers") void learn(); });
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (menu) toggleMenu(false);
  else if (asking || leaving) document.querySelector<HTMLElement>(".dialog button")?.click();
  else if (linkAsks()) { link = null; draw(); }
  else if (state.move) { closeMove(); draw(); }
  else if (screen) go(null);
});
/** From the strip to what is below it in this view, and back. The ring shows also after a click with the mouse. */
function nextPart() {
  if (menu || asking || leaving || linkAsks() || state.move) return;
  const how = { focusVisible: true };
  // While something is on, the usual button can be off or missing.
  if (showing() && document.activeElement?.closest(".strip")) (document.querySelector<HTMLElement>("[data-first]:not(:disabled)") ?? document.querySelector<HTMLElement>("main button:enabled"))?.focus(how);
  else first()?.focus(how);
}
/** After the last button of the strip comes the page. */
document.addEventListener("keydown", event => {
  if (event.key !== "Tab" || event.shiftKey || covered || showing() || document.activeElement !== [...document.querySelectorAll(".strip button:enabled")].filter(button => button.checkVisibility()).at(-1)) return;
  event.preventDefault();
  void app.cover(false);
});

document.addEventListener("pointerdown", () => { atPress = state.reader; });
for (const end of ["pointerup", "pointercancel"]) document.addEventListener(end, keepOrGive);

let settling: ReturnType<typeof setTimeout> | undefined;
/** The strip has the keyboard only while one of its buttons has it. Else the page gets it. A moment later, because the keyboard comes to this view just before its button gets it, and leaves just after the page was asked to take it. */
function keepOrGive() {
  settling ??= setTimeout(() => {
    settling = undefined;
    if (!covered && !showing() && document.hasFocus() && !document.activeElement?.matches(".strip button:enabled:not([hidden])")) void app.cover(false);
  }, 50);
}
function takeBack(id: ReaderAct) {
  const button = document.querySelector<HTMLButtonElement>("#" + id);
  // It was off under a question of the page, and the state that turns it on comes a moment later.
  if (button) button.disabled = false;
  button?.focus({ focusVisible: true } as FocusOptions);
  keepOrGive();
}
app.onShow(next => next === "switch-account" ? void switchAccount() : next === "agents" ? void showAgents() : next === "add-to-send" ? go("add", null, true) : next === "next-part" ? nextPart() : next && typeof next === "object" ? "reader" in next ? takeBack(next.reader) : "signOut" in next ? askSignOut(next.signOut) : askLeaving(next) : go(next));
app.onLink(takeLink);
function renew(next: State) {
  if (!take(next)) return;
  // A form keeps what was typed in it. Its screen does not depend on the list.
  if (screen === "add" && !state.move) return;
  const focused = document.activeElement !== document.body;
  draw();
  if (focused && document.activeElement === document.body) document.querySelector<HTMLElement>("[data-first]")?.focus();
}
app.onState(renew);
void refresh().then(draw);
