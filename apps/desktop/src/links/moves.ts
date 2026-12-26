import { setTimeout as pause } from "node:timers/promises";
import { RequestError } from "@reslope/connections/requests";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { artifact, read, readSite, type Ask } from "./content";
import type { Account, createLinks, Link, Target } from "./index";

type Engine = Awaited<ReturnType<typeof createLinks>>;
/** An account that the app knows. `id` is its connection. */
export interface Place extends Account { id: string; server: string; account: string; signedIn: boolean }
/** When a side got its newest version, and from whom. */
export interface Change { at: number; by?: string }

/** The version that a server refused for its size, which the person can leave out. Never the newest one, because then there would be nothing to send. */
export type Skip = { id: string } | "newest";

/** How the last move ended, if the state alone does not say it. */
export type Ending =
  | { is: "stopped"; n: number; total: number; first: boolean }
  /** The artifact was gone on the server, and is there again. Other people may see it. */
  | { is: "back" }
  /** The newest version of the server is here now. */
  | { is: "got" }
  /** This side got a version of its own before the Get could write, so nothing was replaced. */
  | { is: "changed-here" }
  /** The version of the server is here now, and the one from here is an artifact of its own with this title. */
  | { is: "taken"; title?: string }
  /** The server got another version while the person chose. `sent` says that some versions from here went there before it. */
  | { is: "moved-on"; sent?: boolean }
  /** `reason` is the text of the side that refused. `nothing` says that nothing of a first Send is there for sure. */
  | { is: "refused"; reason: string; version?: number; first: boolean; nothing: boolean; skip?: Skip }
  | { is: "too-large"; name: string; size: number; limit: number; version?: number; skip?: Skip }
  /** The library on this computer failed, the file with the links cannot be read, a write here got no clear answer, or something else went wrong. */
  | { is: "library" | "file" | "unsure" | "failed" };

export type Problem = Exclude<Ending, { is: "stopped" | "back" | "got" | "changed-here" | "taken" | "moved-on" }>;

/** What the window about one artifact shows. The app draws it above the page. It has no account's id, and the host of a server only when the app no longer has its name. */
export interface MoveView {
  title: string;
  versions: number;
  at: "loading" | "links" | "choose" | "link" | "run" | "problem";
  /** With "choose": the accounts that it can go to. */
  places?: Pick<Place, "id" | "server" | "account" | "signedIn">[];
  /** With "links": one for each server that it is on. */
  links?: (Pick<Link, "state"> & { server: string })[];
  /** The connection of the account in the window, if the app has it. */
  place?: string;
  server?: string;
  account?: string;
  /** With "link". Without a state it is a first Send that did not get to its end. `there` says whether the server has any of it. */
  link?: Pick<Link, "state" | "notSent" | "maySend" | "notChecked" | "checkedAt"> & { there: boolean };
  comparing?: boolean;
  here?: Change;
  /** Missing while both sides changed and this is not known of the version that the person would choose about. There is no `press` then either. */
  there?: Change;
  /** What the button would do now, and what this is about. A press gives it back, so it never starts something else than its button said. */
  press?: Press;
  /** Whether it can also go to another server. */
  more?: boolean;
  /** What runs, or what the ending is about. */
  move?: Press["move"];
  n?: number;
  total?: number;
  ending?: Ending;
}

/** "new" makes a private artifact there, "send" adds versions to the one that is linked, "get" takes its newest version, and "keep" and "take" are the two choices when both sides changed. `seen` is the version of the server that the person chose about. `place` is the account that it goes to, and is missing while the person still chooses one. */
export interface Press { move: "new" | "send" | "get" | "keep" | "take"; state?: Link["state"]; place?: string; seen?: string }

/** What the interface of this computer may know about an artifact: the state, the server's name, and what runs. */
export interface Word { server: string; state?: Link["state"]; maySend?: boolean; move?: Press["move"]; n?: number; total?: number }

interface Host {
  /** Opens the links of the library. */
  open(): Promise<Engine>;
  /** Asks the library with a path. */
  library: Ask;
  /** Asks as this account, with a full address. */
  server(account: Account): Ask;
  places(): Promise<Place[]>;
  changed(): void;
  /** How long the app leaves a link alone before it compares it again by itself. */
  rest?: number;
  /** How long a server can take for one comparison. */
  patience?: number;
}
interface Run { target: Target; move: Press["move"]; n: number; total: number; control: AbortController }
interface Shown {
  slug: string; at: "loading" | "links" | "choose" | "link" | "file" | "library"; title: string; versions: number;
  target?: Target; here?: Change; there?: Change & { id: string }; comparing?: boolean;
  /** The comparison that runs. */
  asking?: Promise<unknown>;
  /** A Send in this window found the account signed out. */
  signedOut?: boolean;
}

const same = (one: Account, other: Account) => one.baseUrl === other.baseUrl && one.accountId === other.accountId;
/** After a refusal, the engine keeps a link only if something can be there. One to an artifact that is gone stays for the next try. */
const nothingThere = (link?: Link) => !link || !link.notChecked && (link.state === "gone-there" || link.state === "not-sent" && !link.pair);
const isBack = (before?: Link, now?: Link) => before?.state === "gone-there" && now?.there === before.there && now?.state !== "gone-there";
const isChoice = (link?: Link) => link?.state === "both-changed" || link?.state === "unknown-here";
/** These write to this computer. */
const comes = (move: Press["move"]) => move === "get" || move === "take";
/** These need a window of their own. The others say something above the state. */
const isProblem = (ending: Ending): ending is Problem => !["stopped", "back", "got", "changed-here", "taken", "moved-on"].includes(ending.is);
const targetOf = ({ here, baseUrl, accountId }: Target): Target => ({ here, baseUrl, accountId });
const idOf = ({ here, baseUrl }: Target) => JSON.stringify([here, baseUrl]);
/** What needs a decision comes first. */
const order: Link["state"][] = ["both-changed", "unknown-here", "gone-there", "newer-there", "not-sent", undefined, "same"];
const byNeed = (one: Link, other: Link) => order.indexOf(one.state) - order.indexOf(other.state);

function endingOf(error: unknown, move: Press["move"], left?: Link): Ending {
  const first = move === "new";
  if (error instanceof UploadProblem && error.kind !== "unknown") {
    const { version, office } = error as { version?: number; office?: { name: string; size: number; limit: number } };
    return office ? { is: "too-large", ...office } : { is: "refused", reason: error.message.slice(0, 300), version, first, nothing: nothingThere(left) };
  }
  // The engine keeps what a server does not answer in the link. So an error like that is the library's.
  const { status } = Object(error);
  if (comes(move) && error instanceof UploadProblem) return { is: "unsure" };
  return { is: error instanceof RequestError || status === 401 || status === 429 || status >= 500 ? "library" : "failed" };
}

/**
 * The moves of a person's artifacts between this computer and servers, and the window about one of them. Only the app's own view may call what starts a move.
 * A move goes on when the window closes, one for each artifact at a time. Nothing starts or goes on by itself.
 */
export function createMoves({ open, library, server, places, changed, rest = 5 * 60_000, patience = 30_000 }: Host) {
  let engine: Engine | undefined, opening: Promise<Engine | undefined> | undefined, shown: Shown | null = null, known: Place[] = [];
  /** Until the library stops or the app quits. Each start of the library reads the file again, because somebody can have put a backup in its place. */
  let life = new AbortController(), on = false, over = false, ended: Promise<unknown> = Promise.resolve();
  /** `gone` is the artifact on the server that was gone already when the move began. */
  const runs = new Map<string, Run>(), endings = new Map<string, Ending & { target?: Target; move?: Press["move"]; gone?: string; seen?: string }>(), looked = new Map<string, number>();
  let looking = Promise.resolve();
  /** What `look` still has to compare: artifacts, and "" for a round. A new version can come right after a comparison, so each request counts, but only once. */
  const waiting = new Set<string>();
  /** Some networks never answer, and a Send waits for the comparison before it. */
  const patient = () => AbortSignal.any([life.signal, AbortSignal.timeout(patience)]);

  /** A file that cannot be read is tried again with the next start of the library, and with the next window. */
  function links() {
    if (opening) return opening;
    const mine: Promise<Engine | undefined> = ended.then(open).then(opened => mine === opening ? engine = opened : undefined).catch(() => { if (mine === opening) opening = undefined; return undefined; });
    return opening = mine;
  }
  /** Ends all that runs, and forgets what was read. */
  function halt() {
    life.abort();
    // The next engine opens the file only after the last write of this one.
    ended = Promise.all([ended, engine?.close()]);
    if (!over) life = new AbortController();
    engine = opening = undefined;
    shown = null;
    runs.clear();
    endings.clear();
    looked.clear();
    waiting.clear();
    looking = Promise.resolve();
    if (!over) changed();
  }
  async function refresh() {
    const { signal } = life, found = await places();
    if (!signal.aborted) known = found;
  }
  const placeOf = (account: Account) => known.find(place => same(place, account));
  const nameOf = (account: Account) => (placeOf(account) ?? known.find(({ baseUrl }) => baseUrl === account.baseUrl))?.server ?? new URL(account.baseUrl).host;
  const linksOf = (slug: string) => (engine?.list(slug) ?? []).sort(byNeed);
  const linkOf = (target: Target) => linksOf(target.here).find(link => same(link, target));
  const pressOf = (link?: Link, to?: Target): Press => ({ move: !link?.pair || link.state === "gone-there" ? "new" : link.state === "newer-there" ? "get" : isChoice(link) ? "take" : "send", state: link?.state, place: to && placeOf(to)?.id,
    ...isChoice(link) && { seen: link?.latestThere } });
  const goneOf = (target?: Target) => { const link = target && linkOf(target); return link?.state === "gone-there" ? link.there : undefined; };
  /** What went wrong, until the artifact is gone since then: "Send again" would make a new one. */
  function problemOf(slug: string) {
    const ending = endings.get(slug), gone = goneOf(ending?.target);
    return ending && isProblem(ending) && (!gone || gone === ending.gone) ? ending : undefined;
  }
  /** Whom the window is about: the account of the move that failed, or the one that it compares. */
  const aboutOf = ({ slug, target }: Shown) => problemOf(slug)?.target ?? target;
  /** One artifact has one account on a server. */
  const free = (slug: string) => known.filter(({ baseUrl }) => !linksOf(slug).some(link => link.baseUrl === baseUrl));

  const newest = async (ask: Ask, slug: string): Promise<Change & { count: number; id: string }> => {
    const { versions } = await read<{ versions: { id: string; createdAt: number; actor?: { name: string | null; own: boolean } }[] }>(ask, artifact(slug) + "/versions?activity=1");
    const [{ id, createdAt, actor }] = versions;
    return { at: createdAt, by: !actor?.own && actor?.name || undefined, count: versions.length, id };
  };

  /** Brings the window in line with what is known now. It never goes from one account to another by itself. */
  function settle(mine: Shown, target = mine.target) {
    const now = linksOf(mine.slug), run = runs.get(mine.slug), link = target ? now.find(link => same(link, target)) : now.length === 1 ? now[0] : undefined;
    mine.target = run?.target ?? (link ? targetOf(link) : undefined);
    mine.at = mine.target ? "link" : now.length && !target ? "links" : "choose";
  }

  async function show(slug: string) {
    const mine: Shown = shown = { slug, at: "loading", title: "", versions: 0 };
    changed();
    const opened = await links();
    let at: Shown["at"] | undefined = opened ? undefined : "file";
    if (opened) try {
      const [site, change] = await Promise.all([readSite(library, slug), newest(library, slug), refresh()]);
      Object.assign(mine, { title: site.title, versions: change.count, here: { at: change.at } });
    } catch { at = "library"; }
    if (mine !== shown) return;
    if (at) mine.at = at;
    else settle(mine);
    changed();
    if (mine.at === "link") await compare(mine);
  }

  /** Asks both sides. What was known before stays on the screen meanwhile. */
  const compare = (mine: Shown) => mine.asking = ask(mine);
  async function ask(mine: Shown) {
    const { target } = mine;
    if (!engine || !target || runs.has(mine.slug) || mine.comparing) return;
    mine.comparing = true;
    changed();
    looked.set(idOf(target), Date.now());
    let failed = false;
    const signal = patient(), before = linkOf(target);
    // Without an answer in time, what was known last stays on the screen.
    const link = await engine.check(target, signal).catch(() => { failed = !signal.aborted; });
    await facts(mine, link);
    mine.comparing = false;
    if (mine === shown && !runs.has(mine.slug)) {
      if (failed) endings.set(mine.slug, { is: "library" });
      else if (isBack(before, linkOf(target))) endings.set(mine.slug, { is: "back" });
    }
    if (mine === shown && !runs.has(mine.slug)) settle(mine);
    changed();
  }
  async function facts(mine: Shown, link: Link | undefined | void) {
    const here = await newest(library, mine.slug).catch(() => undefined);
    if (here) Object.assign(mine, { versions: here.count, here: { at: here.at } });
    if (!link?.there || link.notChecked || link.state === "gone-there") return;
    const there = await newest((path, init) => server(link)(link.baseUrl + path, { ...init, signal: patient() }), link.there).catch(() => undefined);
    if (there) mine.there = { at: there.at, by: there.by, id: there.id };
  }

  /** What a Get or a choice led to, by the link after it. Nothing if the state in the window says it all. */
  async function resultOf(move: Press["move"], link?: Link, seen?: string, before?: Link): Promise<Ending | undefined> {
    if (!link || link.notChecked) return;
    if (isChoice(link)) return seen !== undefined && seen !== link.latestThere ? { is: "moved-on", ...link.pair?.there !== before?.pair?.there && { sent: true } } : comes(move) ? { is: "changed-here" } : undefined;
    if (link.state !== "same" || !comes(move)) return;
    if (move === "get") return { is: "got" };
    // An earlier Keep can have arrived late. Then this Take did nothing, and what is saved is older.
    if (link.pair?.there !== seen) return;
    return { is: "taken", title: link.savedHere && await readSite(library, link.savedHere).then(({ title }) => title, () => undefined) };
  }

  function begin(target: Target, move: Press["move"], total: number, seen = "", skip?: string) {
    const { here: slug } = target, first = move === "new";
    if (!engine || runs.has(slug) || life.signal.aborted) return;
    const control = new AbortController(), end = life.signal, signal = AbortSignal.any([control.signal, end]);
    const run: Run = { target, move, n: 1, total, control };
    const options = { signal, skip, progress(n: number, total: number) {
      // Take theirs first saves the version from here.
      Object.assign(run, move === "take" ? { n: 2, total: 2 } : { n, total });
      changed();
    } };
    const gone = goneOf(target);
    endings.delete(slug);
    runs.set(slug, run);
    async function go(engine: Engine): Promise<Ending | undefined> {
      const before = linkOf(target);
      try {
        const link = first ? await engine.firstSend(target, options) : move === "get" ? await engine.get(target, options)
          : move === "keep" ? await engine.keepMine(target, seen, options) : move === "take" ? await engine.takeTheirs(target, seen, options) : await engine.send(target, options);
        // The answer about its first version was lost, and is found now. The rest goes with a Send.
        if (first && before && !before.pair && link?.state === "not-sent" && link.maySend) await engine.send(target, options);
        return isBack(before, link) ? { is: "back" } : resultOf(move, link, seen || undefined, before);
      } catch (error) {
        if (end.aborted) return;
        await engine.check(target, patient()).catch(() => {});
        const link = linkOf(target);
        // What the check found wins. No button here may send to the old artifact before the person knows that it is back.
        if (isBack(before, link)) return { is: "back" };
        // It arrived all the same, or there is something else to decide now.
        if (comes(move) && link?.state !== before?.state || seen && isChoice(link) && link?.latestThere !== seen) return resultOf(move, link, seen || undefined, before);
        const ending = control.signal.aborted ? undefined : endingOf(error, move, link);
        // The refused first version is there.
        if (first && link?.pair && link.state !== "gone-there" && ending?.is === "refused" && (ending.version ?? 1) === 1) return;
        if (ending?.is === "refused" || ending?.is === "too-large") {
          const { id, reason } = error as { id?: string; reason?: string };
          if (id && reason === "too-large" && !comes(move)) ending.skip = id === (await newest(library, slug).catch(() => null))?.id ? "newest" : { id };
          // Not all the versions before this one are there.
          if (skip && ending.is === "refused") ending.first = false;
        }
        if (ending) return ending;
        return { is: "stopped", n: link?.pair && link.state === "not-sent" ? Math.max(0, run.total - (link.notSent ?? 0)) : link?.state === "same" ? run.total : 0, total: run.total, first };
      }
    }
    void go(engine).then(async ending => {
      if (end.aborted) return;
      runs.delete(slug);
      if (ending && !(ending.is === "stopped" && ending.n === ending.total)) endings.set(slug, { ...ending, target, move, gone, seen });
      const mine = shown;
      if (mine?.slug === slug) {
        settle(mine, target);
        mine.signedOut = linkOf(target)?.notChecked === "signed-out";
        changed();
        await facts(mine, linkOf(target));
      }
      changed();
    });
    changed();
  }

  /** Compares the links of one artifact at once, or takes a round through all that nobody has compared for a while. An account that cannot be asked now is left out for the rest of the round. */
  function look(slug = "") {
    const end = life.signal;
    if (waiting.has(slug)) return looking;
    waiting.add(slug);
    async function round() {
      if (slug) await pause(Math.max(0, ...linksOf(slug).map(link => (looked.get(idOf(link)) ?? 0) + rest / 60 - Date.now())));
      if (end.aborted) return;
      waiting.delete(slug);
      if (!await links()) return;
      await refresh();
      const silent = new Set<string>();
      for (const link of engine?.list(slug || undefined) ?? []) {
        const id = idOf(link), account = JSON.stringify([link.baseUrl, link.accountId]);
        if (!engine || end.aborted) return;
        // A comparison can bring an artifact back that was gone. Only the window does that, because it says so.
        if (link.state === "gone-there") continue;
        if (!link.here || silent.has(account) || runs.has(link.here) || !slug && Date.now() - (looked.get(id) ?? 0) < rest) continue;
        looked.set(id, Date.now());
        const now = await engine.check(targetOf(link), patient()).catch(() => null);
        if (now === null || now?.notChecked) silent.add(account);
        changed();
        await pause(50);
      }
      changed();
    }
    const done = (slug ? round() : looking.then(round)).catch(() => {});
    if (!slug) looking = done;
    return done;
  }

  function view(): MoveView | null {
    if (!shown) return null;
    const { slug, at, title, versions, target, here, there, comparing } = shown, about = aboutOf(shown);
    const run = runs.get(slug), base = { title, versions }, { target: _, gone: _gone, seen: _seen, move, ...ended } = endings.get(slug) ?? {}, ending = "is" in ended ? ended : undefined;
    if (at === "loading") return { ...base, at };
    if (at === "file" || at === "library") return { ...base, at: "problem", ending: { is: at } };
    const place = about && { place: placeOf(about)?.id, server: nameOf(about), account: placeOf(about)?.account };
    if (run) return { ...base, ...place, server: nameOf(run.target), at: "run", move: run.move, n: run.n, total: run.total };
    if (problemOf(slug)) return { ...base, ...place, at: "problem", move, ending, press: about && pressOf(linkOf(about), about) };
    if (at === "links") return { ...base, at, links: linksOf(slug).map(link => ({ state: link.state, server: nameOf(link) })), more: free(slug).length > 0 };
    if (at === "choose") return { ...base, at, places: free(slug).map(({ id, server, account, signedIn }) => ({ id, server, account, signedIn })), ending, press: pressOf() };
    const link = target && linkOf(target);
    if (!link) return { ...base, at: "loading" };
    const { state, notSent, maySend, checkedAt } = link;
    // The engine asks no server about a first Send that has nothing there. So the app says itself whether the account can go on.
    const out = !link.pair && (shown.signedOut || !placeOf(link)?.signedIn), notChecked = out ? "signed-out" : !link.pair && link.notChecked === "signed-out" ? undefined : link.notChecked;
    // The person chooses about what the window says, so both must be the same version.
    const blind = isChoice(link) && there?.id !== link.latestThere;
    return { ...base, ...place, at, link: { state, notSent, maySend, notChecked, checkedAt, there: !!link.pair }, comparing, here, there: blind || !there ? undefined : { at: there.at, by: there.by }, more: free(slug).length > 0, move, ending, press: blind ? undefined : pressOf(link, link) };
  }

  return {
    /** The library runs. Also called while it already does. */
    start() {
      if (!on && !over) {
        on = true;
        halt();
      }
      void look();
    },
    /** The library does not run. */
    libraryStopped() {
      if (!on || over) return;
      on = false;
      halt();
    },
    look,
    show,
    view,
    close() {
      if (shown && !runs.has(shown.slug)) endings.delete(shown.slug);
      shown = null;
      changed();
    },
    /** Starts a move with this account, which the person has chosen or which the button was about. If the window is about something else now than its button said, nothing starts, and the window shows what is. */
    begin(move: Press["move"], state?: Link["state"], placeId?: string, seen?: string, skip?: string) {
      if (!shown || shown.at === "loading" || shown.at === "file" || shown.at === "library") return;
      const { slug, versions, at } = shown, about = aboutOf(shown), place = known.find(({ id }) => id === placeId);
      if (!place || !(about ? same(about, place) : at === "choose" && free(slug).includes(place))) return changed();
      const to = { here: slug, baseUrl: place.baseUrl, accountId: place.accountId };
      const link = linkOf(to), now = pressOf(link);
      if (now.state !== state || now.seen !== seen || (now.seen === undefined ? now.move !== move : move !== "take" && !(move === "keep" && link?.maySend))) {
        if (!runs.has(slug)) {
          endings.delete(slug);
          // The engine would say the same.
          if (seen !== undefined && now.seen !== undefined && now.seen !== seen) endings.set(slug, { is: "moved-on" });
        }
        return changed();
      }
      // While a comparison still runs, the engine asks once more before it writes, and a first Send never adds to an artifact that is there.
      begin(to, move, move === "get" ? 1 : move === "take" ? 2 : link?.pair && move !== "new" ? link.notSent ?? 1 : versions, seen, skip);
      // The window shows the move, whatever it was about before.
      if (runs.has(slug)) shown.target = to;
      changed();
    },
    /** Sends on without the version that this window says was refused. */
    skip(state?: Link["state"], placeId?: string, id?: string) {
      const ending = shown && endings.get(shown.slug), about = shown && aboutOf(shown);
      if (!ending || !about || !("skip" in ending) || typeof ending.skip !== "object" || ending.skip.id !== id) return changed();
      const link = linkOf({ ...about, here: shown!.slug }), chose = isChoice(link);
      this.begin(chose ? "keep" : pressOf(link).move, state, placeId, chose ? ending.seen : undefined, id);
    },
    stop() { if (shown) runs.get(shown.slug)?.control.abort(); },
    async compare() {
      if (!shown) return;
      if (shown.at === "file" || shown.at === "library") return show(shown.slug);
      endings.delete(shown.slug);
      changed();
      await compare(shown);
    },
    /** Picks one of the servers in the window, or none to choose another one. */
    async pick(index?: number) {
      const mine = shown;
      if (!mine || runs.has(mine.slug)) return;
      endings.delete(mine.slug);
      const link = index === undefined ? undefined : linksOf(mine.slug)[index];
      Object.assign(mine, { target: link && targetOf(link), at: link ? "link" : "choose", there: undefined });
      changed();
      await compare(mine);
    },
    async split() {
      const mine = shown, target = mine?.target;
      if (!mine || !target) return;
      // A comparison can just be finding it again.
      await mine.asking;
      if (mine !== shown || !engine || runs.has(target.here)) return;
      if (linkOf(target)?.state !== "gone-there") return changed();
      await engine.splitOff(target);
      this.close();
    },
    /** The artifact here that Take theirs made of the version from here. */
    saved: () => shown?.target && linkOf(shown.target)?.savedHere,
    /** Where the artifact of the window is on its server. */
    there() {
      const link = shown?.target && linkOf(shown.target);
      return link?.there ? { ...targetOf(link), there: link.there, id: placeOf(link)?.id } : undefined;
    },
    /** One word for each artifact here that is also on a server, or on its way there. */
    words(): Record<string, Word> {
      const words: Record<string, Word> = {};
      for (const link of (engine?.list() ?? []).sort(byNeed)) if (link.here && link.state) words[link.here] ??= { server: nameOf(link), state: link.state, maySend: link.maySend };
      for (const [slug, { target, move, n, total }] of runs) words[slug] = { server: nameOf(target), move, n, total };
      return words;
    },
    /** Ends what runs, for a quit. A later start goes on only when the person asks for it. */
    end() {
      over = true;
      halt();
      return ended;
    },
  };
}
export type Moves = ReturnType<typeof createMoves>;
