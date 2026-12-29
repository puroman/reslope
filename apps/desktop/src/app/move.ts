import { translatorFor } from "@reslope/contracts/i18n";
import type { Change, MoveView, Problem } from "../links/moves";
import { button, h, icon, type Child } from "./elements";

const t = translatorFor("en");
export type Act = "first-get" | "new" | "send" | "get" | "keep" | "take" | "skip" | "mine" | "here" | "stop" | "compare" | "pick" | "split" | "open" | "file" | "close";

interface Tools {
  mac: boolean;
  act(act: Act, value?: string, state?: string, seen?: string, here?: string): void;
  close(): void;
  signIn(place?: string): void;
  settings(): void;
  draw(): void;
}

const clock = (time: number) => new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function changed({ at, by }: Change) {
  const day = new Date(at).toDateString(), time = clock(at), before = new Date();
  before.setDate(before.getDate() - 1);
  const when = day === new Date().toDateString() ? t("Changed today at {time}", { time }) : day === before.toDateString() ? t("Changed yesterday at {time}", { time })
    : t("Changed on {date}", { date: new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) });
  return by ? t("{changed} by {name}", { changed: when, name: by }) : when;
}
function compared(at: number) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return t("Compared just now");
  if (minutes < 60) return minutes === 1 ? t("Compared 1 minute ago") : t("Compared {n} minutes ago", { n: minutes });
  return t("Compared on {date}", { date: new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) });
}
/** Like the words on the cards of the interface. */
const words = { same: () => t("Same on both"), "not-sent": () => t("Changes not sent"), "newer-there": (server: string) => t("Newer on {server}", { server }),
  "both-changed": () => t("Changed on both"), "unknown-here": () => t("Changed on both"), "gone-there": (server: string) => t("Not found on {server}", { server }) };

/** The account that the person has chosen, until the window is about something else. */
let chosen = "";

/** One window for one artifact. Each step takes the place of what it shows. */
export function moveWindow(view: MoveView, { mac, act, close, signIn, settings, draw }: Tools) {
  const { title, versions, server = "", at, ending } = view, here = mac ? t("This Mac") : t("This computer"), names = { title, server, here };
  if (at !== "choose") chosen = "";
  /** Starts what this drawing says, and nothing else. */
  const start = (place = view.press?.place, move = view.press?.move) => view.press && move && act(move, place, view.press.state, view.press.seen, view.press.here);
  // A low window cuts off a long one.
  const inFull = (label: string) => ({ title: label.length > 20 && label });
  const primary = (label: string, click: () => void) => button(label, "btn primary", click, inFull(label));
  const plain = (label: string, click: () => void) => button(label, "btn", click, inFull(label));
  const fact = (drawing: string, name: string, text: string, more?: string) => h("div", { class: "fact" }, icon(drawing), h("dt", {}, name, more && h("span", {}, " · " + more)), h("dd", {}, text));
  const option = (name: string, text: string, control: Child) => h("div", { class: "row option" }, h("div", { class: "main" }, h("b", {}, name), h("small", {}, text)), control);
  const banner = (tone: string, drawing: string, name: string | null, text: string, more?: Child) => h("div", { class: "banner", "data-tone": tone, role: tone === "bad" ? "alert" : "status" }, icon(drawing, 18), h("div", {}, name && h("b", {}, name), text, more));

  const newer = view.press?.seen === undefined ? t("{here} got a newer version, so nothing was sent. Look at what goes now, then send again.", names)
    : t("{here} got a newer version, so nothing was sent. Look at both, then choose again.", names);

  function choose(): Parts {
    const places = view.places ?? [], place = places.find(({ id }) => id === chosen) ?? places.find(({ signedIn }) => signedIn) ?? places[0];
    if (!place) return { body: [h("p", {}, t("There is no other server to send it to."))], foot: [plain(t("Close"), close)] };
    const to = { server: place.server, n: versions };
    return {
      body: [
        ending?.is === "newer-here" && banner("", "info", null, newer),
        h("div", { class: "rows clip", role: "radiogroup", "aria-label": t("Account") }, ...places.map(({ id, server, account, signedIn }) => h("label", { class: "row choice" },
          h("input", { type: "radio", name: "place", value: id, checked: id === place.id, change: () => {
            chosen = id;
            draw();
            document.querySelector<HTMLInputElement>(".move input[name=place]:checked")?.focus();
          } }),
          h("div", { class: "main wrap" }, h("b", {}, server), h("small", {}, signedIn ? account : t("{account} · Signed out", { account })))))),
        h("dl", {}, fact("lock", t("It is private there"), t("Only you and the administrators of {server} can open it until you share it.", to)),
          fact("server", versions === 1 ? t("Its version goes to {server}", to) : t("All {n} versions go to {server}", to), t("The title, description and tags go only this first time.")),
          fact("monitor", t("These stay on {here}", names), t("Comments, sharing, shared data, connections and the official mark."))),
      ],
      // The button names only the server.
      foot: [places.some(({ id, server }) => id !== place.id && server === place.server) && h("small", {}, place.account), plain(t("Cancel"), close), place.signedIn ? primary(t("Send to {server}", to), () => start(place.id)) : primary(t("Sign in to {server}", to), () => signIn(place.id))],
    };
  }

  function getting(): Parts {
    return {
      body: [ending?.is === "stopped" && banner("", "info", null, t("Stopped. Nothing was changed.")),
        h("dl", {}, fact("monitor", t("Only the newest version comes"), t("With its title, description and tags. You can then open it without internet. A Word, Excel or PowerPoint file opens in another program.")),
          fact("server", t("These stay on {server}", names), t("Older versions, comments, sharing, shared data, connections and the official mark.")))],
      foot: [plain(t("Cancel"), close), button(t("Get to {here}", names), "btn primary", () => start(), { ...inFull(t("Get to {here}", names)), "data-first": true })],
    };
  }

  function running(): Parts {
    const { n = 1, total = 1 } = view, what = view.move === "take" ? n < 2 ? t("Saving your version") : t("Getting the version of {server}", names) : view.move === "get" || view.move === "first-get" ? t("Getting the newest version") : total > 1 ? t("Sending version {n} of {total}", { n, total }) : t("Sending the newest version");
    return {
      body: [h("div", { class: "going" }, h("p", { role: "status" }, what), h("progress", { "aria-label": what, max: String(total), value: total > 1 && view.move !== "take" && String(n - .5) })),
        h("p", { class: "lead" }, t("You can close this message. The transfer goes on while Reslope is open."),
          total > 1 && view.move !== "take" && " " + t("If you stop, the versions already on {server} stay there.", names))],
      foot: [plain(t("Stop"), () => act("stop"))],
    };
  }

  function problem(ending: Problem): Parts {
    const say = (name: string, text: string, ...foot: Node[]): Parts => ({ body: [banner("bad", "circle-alert", name, text)], foot });
    const first = view.move === "first-get", get = first || view.move === "get" || view.move === "take", nothing = (view.move === "take" ? t("Your artifact was not changed.") : t("Nothing was changed on {here}.", names)) + " ";
    // After a choice that did not work, the person sees both sides again before the next one.
    const next = (label: string) => view.press?.seen !== undefined ? primary(t("Choose again"), () => act("compare")) : primary(label, () => start());
    // Without a title the person has not read yet what comes.
    const retry = title ? next(t("Try again")) : primary(t("Try again"), () => act("compare")), missing = t("The artifact is not on {here} yet.", names) + " ";
    const again = next(get ? t("Get again") : t("Send again"));
    const skip = "skip" in ending ? ending.skip : undefined, n = "version" in ending ? ending.version ?? 1 : 1;
    const leave = skip === "newest" ? " " + t("Make a smaller version. Then you can skip this one.") : skip ? " " + t("You can skip version {n}. It stays on {here}, and the newest version on {server} will still be complete.", { n, server, here }) : "";
    const past = typeof skip === "object" ? primary(t("Skip version {n}", { n }), () => act("skip", view.press?.place, view.press?.state, skip.id)) : null;
    switch (ending.is) {
      case "refused": {
        const { version = 1, reason, first: firstSend } = ending;
        if (get) return say(first ? t("{here} did not take the artifact", names) : t("{here} did not take the new version", names), nothing + t("{here} says: “{reason}”", { here, reason }), plain(t("Close"), close), again);
        if (firstSend && version === 1 && !ending.nothing) return say(t("{server} did not take version {n}", { server, n: version }), t("{server} says: “{reason}”", { server, reason }) + " " + t("We could not confirm what arrived on {server}.", names), plain(t("Close"), close), primary(t("Check again"), () => act("compare")));
        const left = !firstSend ? ending.nothing ? t("Nothing was sent.") : t("The versions that were sent before it are there.") : version > 2 ? t("Versions 1 to {n} are there.", { n: version - 1 }) : version === 2 ? t("Version 1 is there.") : t("Nothing was sent.");
        return say(t("{server} did not take version {n}", { server, n: version }), left + " " + t("{server} says: “{reason}”", { server, reason }) + leave, plain(t("Close"), close), ...past ? [past] : [again]);
      }
      case "too-large": {
        const size = (bytes: number) => t("{size} MB", { size: (bytes / 1e6).toFixed(1).replace(".0", "") });
        if (first) return say(t("“{name}” is too large to get", { name: ending.name }), nothing + t("It has {size}, and an Office file can have at most {limit} the first time.", { size: size(ending.size), limit: size(ending.limit) }), plain(t("Close"), close));
        if (get) return say(t("“{name}” is too large for a copy", { name: ending.name }), t("It has {size}, and an Office file can have at most {limit} the first time. So your version cannot be saved, and nothing was changed.", { size: size(ending.size), limit: size(ending.limit) }), plain(t("Close"), close), again);
        return say(t("“{name}” is too large to send", { name: ending.name }), t("It has {size}, and an Office file can have at most {limit} the first time. Nothing was sent.", { size: size(ending.size), limit: size(ending.limit) }) + leave, plain(t("Close"), close), ...past ? [past] : []);
      }
      case "library": return say(t("The library on {here} did not answer", names), t("Try again. If it happens again, restart the library in Settings."), plain(t("Open Settings"), settings), primary(t("Try again"), () => act("compare")));
      case "file": return say(t("Get and Send do not work now"), t("Reslope cannot read the file that remembers what is on which server. Your artifacts are safe. Put the file “{file}” back from a backup, then try again.", { file: "links.json" }),
        plain(mac ? t("Show in Finder") : t("Show in folder"), () => act("file")), primary(t("Try again"), () => act("compare")));
      case "gone": return say(t("You cannot open it on {server} any more", names), t("It was deleted there, or you lost access to it. Ask its owner to share it with you, then get it again."), primary(t("Close"), close));
      case "away": return ending.why === "signed-out" ? say(t("You are signed out of {server}", names), missing + t("Sign in, then get it again."), plain(t("Close"), close), primary(t("Sign in to {server}", names), () => signIn(view.place)))
        : ending.why === "busy" ? say(t("{server} is busy", names), missing + t("Wait a minute, then try again."), plain(t("Close"), close), retry)
        : say(t("{server} did not answer", names), missing + t("Check your internet connection, then try again."), plain(t("Close"), close), retry);
      case "other-account": return ending.account ? say(t("It is linked to another account on {server}", names), t("It is already on {here}, for {account}. Get and send its versions with that account.", { here, account: ending.account }), plain(t("Close"), close), primary(t("Use {account}", { account: ending.account }), () => act("pick")))
        : say(t("It is linked to another account on {server}", names), t("It is already on {here}, for an account that is not in this app.", names), plain(t("Close"), close), primary(t("Open on {here}", names), () => act("here")));
      case "other-gets": return say(t("Another account gets it now"), t("{account} is getting it now. Wait until it is on {here}.", { here, account: ending.account ?? t("Another account") }), primary(t("Close"), close));
      case "linked-elsewhere": return say(t("Its copy on {here} is linked to another artifact", names), t("Nothing was replaced. Getting it again makes a new copy."), plain(t("Close"), close), again);
      case "unsure": return say(t("Could not confirm it"), t("{here} did not say whether it has the new version. Trying again writes nothing twice.", names), plain(t("Close"), close), next(t("Try again")));
      default: return get ? say(t("The answer from {server} was cut off", names), nothing + t("Try again."), plain(t("Close"), close), next(t("Try again"))) : say(t("The Send did not finish"), t("{here} and {server} may not have the same versions now. Compare them, then send the rest.", names), plain(t("Close"), close), primary(t("Compare"), () => act("compare")));
    }
  }

  function linked(): Parts {
    const { link = { there: false }, comparing, here: mine, there, more, account, place } = view, { state, notSent = 0, maySend, notChecked, checkedAt } = link;
    const see = view.onServer ? plain(t("Open on {here}", names), () => act("here")) : place && link.there ? plain(t("Open on {server}", names), () => act("open")) : null, n = { n: notSent, server, here };
    let say = "", main: Node | null = null, other: Node | null = null, options: Node | null = null, refusal = "";
    if (notChecked) {
      const last = state && link.there ? " " + t("This is what was known last.") : "";
      say = (notChecked === "offline" ? t("{server} did not answer.", names) : notChecked === "busy" ? t("{server} is busy. Wait a minute, then try again.", names) : t("You are signed out of {server}.", names)) + last;
      main = notChecked === "signed-out" ? primary(t("Sign in to {server}", names), () => signIn(place)) : link.there ? primary(t("Check again"), () => act("compare")) : primary(t("Try again"), () => start());
    } else if (state === undefined) {
      say = t("The first transfer stopped early. Select Send to resume.");
      main = primary(t("Send"), () => start());
    } else if (state === "not-sent" && !link.there) {
      say = t("Not sent to {server} yet.", names);
      main = primary(t("Send to {server}", names), () => start());
    } else if (state === "same") {
      say = t("Both have the same newest version.");
      other = see;
    } else if (state === "not-sent") {
      say = notSent === 1 ? t("1 version from {here} is not on {server} yet.", n) : t("{n} versions from {here} are not on {server} yet.", n);
      other = see;
      if (maySend) main = primary(notSent === 1 ? t("Send 1 version") : t("Send {n} versions", n), () => start());
      else refusal = t("You can open it on {server}, but not change it there. So you can get versions, but not send them.", names);
    } else if (state === "gone-there") {
      say = t("It was deleted on {server}, or you lost access to it. Your artifact on {here} is not affected.", names);
      options = h("div", { class: "rows" },
        option(t("Send it again as a new artifact"), t("It gets a new link on {server}. It is private there.", names), plain(t("Send as new artifact"), () => start())),
        option(t("Disconnect it from {server}", names), t("It stays on {here}. Reslope no longer looks for it on {server}.", names), plain(t("Disconnect"), () => act("split"))));
    } else if (state === "newer-there") {
      say = t("{server} has a newer version. Only the newest one comes. Older ones stay on {server}.", names);
      other = see;
      main = primary(t("Get newest version"), () => start());
    } else {
      const known = state === "both-changed", asks = !!view.press, when = (change?: Change) => change ? changed(change) + ". " : "";
      say = (known ? t("It was changed on {here} and on {server}.", names) : t("The version that both had is no longer on {here}. So Reslope cannot tell what is new here.", names)) + (asks && maySend ? " " + t("Which one do you want as the newest on both?") : "");
      other = see;
      if (!asks && !comparing) main = primary(t("Check again"), () => act("compare"));
      if (!maySend) refusal = t("You can open it on {server}, but not change it there.", names);
      if (asks) options = h("div", { class: "rows" },
        maySend && option(t("Your version from {here}", names), when(mine) + (!known ? t("Only your newest version goes to {server}.", names) : notSent === 1 ? t("Your new version goes to {server}.", names) : t("Your {n} new versions go to {server}.", n))
          + " " + t("The version there stays in its list of versions."), plain(t("Keep mine"), () => start(undefined, "keep"))),
        option(t("The version from {server}", names), when(there) + t("It comes to {here}. Yours is saved first, as a separate private artifact on {here}.", names), plain(t("Take theirs"), () => start(undefined, "take"))));
    }
    const sent = ending?.is === "stopped" && view.move !== "get" && view.press?.seen === undefined ? { n: ending.n, total: ending.total, server, first: ending.first && ending.n > 0 } : undefined, counts = sent && { n: sent.n, total: sent.total, server };
    const stopped = sent && counts ? (!sent.n ? t("Stopped.") : (sent.first ? t("Stopped. {n} of {total} versions are on {server}.", counts) : t("Stopped. {n} of {total} versions were sent.", counts)) + " " + t("The next Send goes on from there.")) : "";
    const taken = ending?.is === "taken" && ending.title;
    const done = ending?.is === "got" ? t("The newest version is on {here}.", names) : ending?.is !== "taken" ? ""
      : t("{here} now has the version of {server}.", names) + (taken ? " " + t("Your version is saved as “{title}”, a separate private artifact on {here}.", { title: taken, here }) : "");
    const note = stopped || (ending?.is === "stopped" ? view.move === "take" ? t("Stopped. Your artifact was not changed.") : t("Stopped. Nothing was changed.") : ending?.is === "changed-here" ? t("It was changed on {here} before the new version could come. Nothing was replaced.", names)
      : ending?.is === "moved-on" ? ending.sent ? t("{server} got another version. Look at it and choose again.", names) : t("{server} got another version while you were choosing. Nothing was changed. Look at it and choose again.", names)
      : ending?.is === "newer-here" ? newer
      : ending?.is === "back" ? t("It is on {server} again. People who can open it there will see what you send.", names) : "");
    return {
      body: [note && banner("", "info", null, note), done && banner("good", "circle-check", null, done, taken && button(t("Open your version"), "link", () => act("mine"))), !(done && state === "same") && !(stopped && state === "not-sent" && !notChecked) && h("p", {}, say), refusal && h("p", { class: "lead" }, refusal),
        !options && h("dl", {}, mine && fact("monitor", here, changed(mine)),
          fact("server", server, sent?.first && counts ? sent.n === 1 ? t("Has the first version") : t("Has the first {n} versions", counts) : there ? changed(there) : !link.there && state === "not-sent" && !notChecked ? t("Nothing is there yet") : comparing ? t("Asking…") : t("Not known now"), account)),
        options,
        more && button(t("Send to another server"), "link", () => act("pick"))],
      foot: [h("small", {}, comparing ? t("Comparing…") : checkedAt ? compared(checkedAt) : ""), other, main],
    };
  }

  const several = (): Parts => ({
    body: [h("p", {}, t("It is on more than one server. Which one do you mean?")),
      h("div", { class: "rows clip" }, ...(view.links ?? []).map(({ server, state, account }, index, links) =>
        h("button", { type: "button", class: "pick", click: () => act("pick", String(index)) },
          h("span", {}, h("b", {}, server),
            account && links.some((other, i) => i !== index && other.server === server) && h("small", {}, account),
            h("small", {}, state ? words[state](server) : t("Not finished"))), icon("chevron-right")))),
      view.more && button(t("Send to another server"), "link", () => act("pick"))],
    foot: [plain(t("Close"), close)],
  });

  const { body, foot } = at === "loading" ? { body: [h("p", { class: "lead", role: "status" }, t("One moment…"))], foot: [] } : at === "choose" ? choose() : at === "get" ? getting() : at === "run" ? running() : at === "links" ? several()
    : at === "problem" && ending ? problem(ending as Problem) : linked();
  const name = !title ? t("Get and Send") : at === "choose" ? t("Send “{title}” to a server", names) : view.move === "first-get" ? t("Get “{title}” to {here}", names) : server ? t("“{title}” on {server}", names) : t("“{title}”", names);
  // While it loads, the keyboard is on the title. A button would keep it.
  return h("div", { class: "scrim move top", click: event => { if (event.target === event.currentTarget) close(); } },
    h("div", { class: "dialog", role: "dialog", "aria-labelledby": "moves" },
      h("header", {}, h("h2", { id: "moves", ...at === "loading" && { tabindex: "-1", "data-first": true } }, name), button(icon("x"), "btn ghost icon", close, { "aria-label": t("Close"), "data-first": at !== "get" })),
      h("div", { class: "body" }, ...body), foot.some(Boolean) && h("footer", {}, ...foot)));
}
interface Parts { body: Child[]; foot: Child[] }
