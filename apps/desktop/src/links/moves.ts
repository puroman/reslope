import { setTimeout as pause } from "node:timers/promises";
import { RequestError } from "@reslope/connections/requests";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { artifact, read, readSite, type Ask } from "./content";
import { reason, type Account, type createLinks, type Link, type Source, type Target } from "./index";

type Engine = Awaited<ReturnType<typeof createLinks>>;
/** An account that the app knows. `id` is its connection. */
export interface Place extends Account { id: string; server: string; title?: string; account: string; signedIn: boolean }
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
  /** This side got a version that the person had not seen before the press, so nothing was sent. */
  | { is: "newer-here" }
  /** `reason` is the text of the side that refused. `nothing` says that nothing of a first Send is there for sure. */
  | { is: "refused"; reason: string; version?: number; first: boolean; nothing: boolean; skip?: Skip }
  | { is: "too-large"; name: string; size: number; limit: number; version?: number; skip?: Skip }
  /** The first Get could not reach the server. */
  | { is: "away"; why: NonNullable<Link["notChecked"]> }
  /** The account cannot open the artifact on the server any more. */
  | { is: "gone" }
  /** The artifact here belongs to another account of the same server. */
  | { is: "other-account"; account?: string }
  /** Another account of the same server gets the artifact at this moment. */
  | { is: "other-gets"; account?: string }
  /** The copy that a lost first Get had made has a link of its own now. */
  | { is: "linked-elsewhere" }
  /** The library on this computer failed, the file with the links cannot be read, a write here got no clear answer, or something else went wrong. */
  | { is: "library" | "file" | "unsure" | "failed" };

export type Problem = Exclude<Ending, { is: "stopped" | "back" | "got" | "changed-here" | "taken" | "moved-on" | "newer-here" }>;

/** What the window about one artifact shows. The app draws it above the page. It has no account's id, and shows an address only to tell servers apart or in place of a missing name. */
export interface MoveView {
  title: string;
  versions: number;
  /** "get" is about an artifact of a server that is not here yet. */
  at: "loading" | "links" | "choose" | "get" | "link" | "run" | "problem";
  /** The window is above the page of the server. */
  onServer?: boolean;
  /** With "choose": the accounts that it can go to. */
  places?: Pick<Place, "id" | "server" | "account" | "signedIn">[];
  /** With "links": one for each server that it is on. */
  links?: (Pick<Link, "state"> & { server: string; account?: string })[];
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

/** "first-get" makes a private artifact here of one on the server, "new" makes a private artifact there, "send" adds versions to the one that is linked, "get" takes its newest version, and "keep" and "take" are the two choices when both sides changed. `seen` is the version of the server that the person chose about, and `here` the newest version from here that the window counted. `place` is the account that it goes to, and is missing while the person still chooses one. */
export interface Press { move: "first-get" | "new" | "send" | "get" | "keep" | "take"; state?: Link["state"]; place?: string; seen?: string; here?: string }

/** What the interface of this computer may know about an artifact: the state, the server's name, and what runs. */
export interface Word { server: string; state?: Link["state"]; maySend?: boolean; /** The last comparison got no answer, so "same" may not be true any more. */ unsure?: true; move?: Press["move"]; n?: number; total?: number }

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
interface Run { target: Target; /** With a first Get, which has no artifact here yet. */ there?: string; move: Press["move"]; n: number; total: number; control: AbortController }
interface Shown {
  slug: string; at: "loading" | "links" | "choose" | "get" | "link" | "file" | "library"; title: string; versions: number;
  target?: Target; here?: Change & { id: string }; there?: Change & { id: string }; comparing?: boolean;
  /** The comparison that runs. */
  asking?: Promise<unknown>;
  /** A Send in this window found the account signed out. */
  signedOut?: boolean;
  onServer?: boolean;
  /** The artifact of a server that is not here yet. `slug` is only a key then, and `target` has no artifact here. */
  from?: Source;
  /** Opens this window anew. */
  again?(): Promise<void>;
  /** It opens as soon as the library runs, so a start of the library does not close it. */
  waits?: boolean;
}

const same = (one: Account, other: Account) => one.baseUrl === other.baseUrl && one.accountId === other.accountId;
/** After a refusal, the engine keeps a link only if something can be there. One to an artifact that is gone stays for the next try. */
const nothingThere = (link?: Link) => !link || !link.notChecked && (link.state === "gone-there" || link.state === "not-sent" && !link.pair);
const isBack = (before?: Link, now?: Link) => before?.state === "gone-there" && now?.there === before.there && now?.state !== "gone-there";
const isChoice = (link?: Link) => link?.state === "both-changed" || link?.state === "unknown-here";
/** These write to this computer. */
const comes = (move: Press["move"]) => move === "first-get" || move === "get" || move === "take";
/** These need a window of their own. The others say something above the state. */
const isProblem = (ending: Ending): ending is Problem => !["stopped", "back", "got", "changed-here", "taken", "moved-on", "newer-here"].includes(ending.is);
const targetOf = ({ here, baseUrl, accountId }: Target): Target => ({ here, baseUrl, accountId });
const idOf = ({ here, baseUrl }: Target) => JSON.stringify([here, baseUrl]);
/** What needs a decision comes first. */
const order: Link["state"][] = ["both-changed", "unknown-here", "gone-there", "newer-there", "not-sent", undefined, "same"];
const byNeed = (one: Link, other: Link) => order.indexOf(one.state) - order.indexOf(other.state);

/** Why the server did not give an artifact that is not here yet. */
function refusalOf(error: unknown): Ending | undefined {
  const { status, code, name } = Object(error);
  if (status === 403 || status === 404) return { is: "gone" };
  if (code === "already-linked") return { is: "linked-elsewhere" };
  const why = reason(error) ?? (error instanceof TypeError || name === "TimeoutError" ? "offline" : undefined);
  return why && { is: "away", why };
}
function endingOf(error: unknown, move: Press["move"], left?: Link): Ending {
  const first = move === "new";
  if (error instanceof UploadProblem && error.kind !== "unknown") {
    const { version, office } = error as { version?: number; office?: { name: string; size: number; limit: number } };
    return office ? { is: "too-large", ...office, version } : { is: "refused", reason: error.message.slice(0, 300), version, first, nothing: nothingThere(left) };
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
  const runs = new Map<string, Run>(), endings = new Map<string, Ending & { target?: Target; move?: Press["move"]; gone?: string; seen?: string; here?: string }>(), looked = new Map<string, number>(),
    /** When a comparison ended without an answer. The engine keeps only a refusal. */
    silences = new Map<string, number>();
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
    if (!shown?.waits) shown = null;
    runs.clear();
    endings.clear();
    looked.clear();
    silences.clear();
    waiting.clear();
    looking = Promise.resolve();
    if (!over) changed();
  }
  async function refresh() {
    const { signal } = life, found = await places();
    if (!signal.aborted) known = found;
  }
  const placeOf = (account: Account) => known.find(place => same(place, account));
  /** Only the app's window gets the title with the address. Pages get the server name. */
  const nameOf = (account: Account, field: "server" | "title" = "server") => {
    const place = placeOf(account) ?? known.find(({ baseUrl }) => baseUrl === account.baseUrl);
    return place?.[field] ?? place?.server ?? new URL(account.baseUrl).host;
  };
  const linksOf = (slug: string) => (engine?.list(slug) ?? []).sort(byNeed);
  /** The first Get of the same artifact by another account. */
  const rivalOf = (from: Source) => [...runs.values()].find(({ target, there }) => there === from.there && target.baseUrl === from.baseUrl && !same(target, from));
  const linkFrom = ({ baseUrl, there }: Source) => engine?.list().find(link => link.baseUrl === baseUrl && link.there === there);
  const linkOf = (target: Target) => linksOf(target.here).find(link => same(link, target));
  /** Before the first version is there, the window counts the versions here by itself, and `newest` is the first of them. */
  const pressOf = (link?: Link, to?: Target, newest?: string): Press => ({ move: !link?.pair || link.state === "gone-there" ? "new" : link.state === "newer-there" ? "get" : isChoice(link) ? "take" : "send", state: link?.state, place: to && placeOf(to)?.id, here: link?.pair ? link.latestHere : newest,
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

  async function show(slug: string, target?: Target, onServer?: boolean) {
    const mine: Shown = shown = { slug, at: "loading", title: "", versions: 0, target, onServer };
    changed();
    const opened = await links();
    let at: Shown["at"] | undefined = opened ? undefined : "file";
    if (opened) try {
      const [site, change] = await Promise.all([readSite(library, slug), newest(library, slug), refresh()]);
      Object.assign(mine, { title: site.title, versions: change.count, here: { at: change.at, id: change.id } });
    } catch { at = "library"; }
    if (mine !== shown) return;
    if (at) mine.at = at;
    else settle(mine);
    changed();
    if (mine.at === "link") await compare(mine);
  }

  /** The window about an artifact of the server whose page is in front. `ready` starts the library if nobody has, and says whether it runs. */
  async function showThere(placeId: string, there: string, ready: () => Promise<boolean>) {
    const mine: Shown = shown = { slug: "", at: "loading", title: "", versions: 0, onServer: true, waits: true, again: () => showThere(placeId, there, ready) };
    changed();
    const up = await ready();
    mine.waits = false;
    const opened = up && await links();
    await refresh().catch(() => {});
    if (mine !== shown) return;
    const place = known.find(({ id }) => id === placeId);
    if (!opened || !place) {
      mine.at = up && !opened ? "file" : "library";
      return changed();
    }
    const from = mine.from = { baseUrl: place.baseUrl, accountId: place.accountId, there }, link = linkFrom(from);
    if (link?.here && same(link, from)) return show(link.here, targetOf(link), true);
    mine.slug = JSON.stringify(["get", from.baseUrl, from.accountId, there]);
    mine.target = { here: "", baseUrl: from.baseUrl, accountId: from.accountId };
    if (!runs.has(mine.slug)) endings.delete(mine.slug);
    if (link?.here) endings.set(mine.slug, { is: "other-account", account: placeOf(link)?.account, target: mine.target });
    else try { mine.title = (await readSite((path, init) => server(from)(from.baseUrl + path, { ...init, signal: patient() }), there)).title; } catch (error) {
      if (mine !== shown || !mine.from) return;
      if (!runs.has(mine.slug)) endings.set(mine.slug, { ...refusalOf(error) ?? { is: "failed" }, target: mine.target });
    }
    // A Get that ran meanwhile can have made it an artifact of this computer.
    if (mine !== shown || !mine.from) return;
    mine.at = "get";
    changed();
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
    const link = await engine.check(target, signal).catch(() => { failed = !signal.aborted; silences.set(idOf(target), Date.now()); });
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
    if (here) Object.assign(mine, { versions: here.count, here: { at: here.at, id: here.id } });
    if (!link?.there || link.notChecked || link.state === "gone-there") return;
    const there = await newest((path, init) => server(link)(link.baseUrl + path, { ...init, signal: patient() }), link.there).catch(() => undefined);
    if (there) mine.there = { at: there.at, by: there.by, id: there.id };
  }

  /** What a move led to, by the link after it. Nothing if the state in the window says it all. */
  async function resultOf(move: Press["move"], link?: Link, seen?: string, before?: Link, here?: string): Promise<Ending | undefined> {
    if (link?.notChecked) return;
    const sent = link?.pair?.there !== before?.pair?.there;
    if (isChoice(link) && seen !== undefined && seen !== link?.latestThere) return { is: "moved-on", ...sent && { sent } };
    // A first Send that wrote nothing leaves no link.
    if (!comes(move) && here !== undefined && link?.latestHere !== here && !sent) return { is: "newer-here" };
    if (!link) return;
    if (isChoice(link)) return comes(move) ? { is: "changed-here" } : undefined;
    if (link.state !== "same" || !comes(move)) return;
    if (move === "get") return { is: "got" };
    // An earlier Keep can have arrived late. Then this Take did nothing, and what is saved is older.
    if (link.pair?.there !== seen) return;
    return { is: "taken", title: link.savedHere && await readSite(library, link.savedHere).then(({ title }) => title, () => undefined) };
  }

  function begin(target: Target, move: Press["move"], total: number, seen = "", skip?: string, seenHere?: string) {
    const { here: slug } = target, first = move === "new";
    if (!engine || runs.has(slug) || life.signal.aborted) return;
    const control = new AbortController(), end = life.signal, signal = AbortSignal.any([control.signal, end]);
    const run: Run = { target, move, n: 1, total, control };
    const options = { signal, skip, seenHere, progress(n: number, total: number) {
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
        let link = first ? await engine.firstSend(target, options) : move === "get" ? await engine.get(target, options)
          : move === "keep" ? await engine.keepMine(target, seen, options) : move === "take" ? await engine.takeTheirs(target, seen, options) : await engine.send(target, options);
        // The answer about its first version was lost, and is found now. The rest goes with a Send.
        if (first && before && !before.pair && link?.state === "not-sent" && link.maySend) link = await engine.send(target, options);
        return isBack(before, link) ? { is: "back" } : resultOf(move, link, seen || undefined, before, seenHere);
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
      if (ending && !(ending.is === "stopped" && ending.n === ending.total)) endings.set(slug, { ...ending, target, move, gone, seen, here: seenHere });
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

  /** Makes a private artifact here of the newest version there. */
  function firstGet(slug: string, target: Target, from: Source) {
    if (!engine || runs.has(slug) || rivalOf(from) || life.signal.aborted) return;
    const control = new AbortController(), end = life.signal, signal = AbortSignal.any([control.signal, end]);
    endings.delete(slug);
    runs.set(slug, { target, there: from.there, move: "first-get", n: 1, total: 1, control });
    async function go(engine: Engine): Promise<Ending | undefined> {
      const before = linkFrom(from);
      try {
        // Another account has begun this, and nothing of it is linked here.
        if (before && !before.here && !same(before, from)) await engine.splitOff(before);
        const link = await engine.firstGet(from, { signal });
        if (!link?.here) return link?.notChecked ? { is: "away", why: link.notChecked } : { is: "failed" };
        return isBack(before, link) ? { is: "back" } : link.state === "same" ? { is: "got" } : undefined;
      } catch (error) {
        if (end.aborted) return;
        // It can have arrived all the same.
        const unfinished: Link = { ...target, there: from.there };
        await engine.check(unfinished, patient()).catch(() => {});
        const link = linkFrom(from);
        if (link?.here) return same(link, from) ? link.state === "same" ? { is: "got" } : undefined : { is: "other-account", account: placeOf(link)?.account };
        if (control.signal.aborted) return { is: "stopped", n: 0, total: 1, first: true };
        // The engine throws what this computer's library did. What the server did not answer is in the link.
        const refusal = refusalOf(error);
        return refusal && refusal.is !== "away" ? refusal : endingOf(error, "first-get");
      }
    }
    void go(engine).then(async ending => {
      if (end.aborted) return;
      runs.delete(slug);
      const link = linkFrom(from), arrived = link?.here && same(link, from) ? targetOf(link) : undefined;
      if (ending) endings.set(arrived?.here ?? slug, { ...ending, target: arrived ?? target, move: arrived ? "get" : "first-get" });
      const mine = shown;
      if (arrived && mine?.slug === slug) {
        // From now on the window is about the artifact here.
        Object.assign(mine, { slug: arrived.here, target: arrived, at: "link", from: undefined, again: undefined });
        changed();
        await facts(mine, link);
      }
      // Another account waited for this in its own window.
      if (mine?.from && mine.slug !== slug && mine.from.there === from.there && mine.from.baseUrl === from.baseUrl) return mine.again!();
      changed();
    });
    changed();
  }

  const wordOf = (link: Link, server: string): Word => ({ server, state: link.state, maySend: link.maySend,
    ...link.state === "same" && (link.notChecked || (silences.get(idOf(link)) ?? 0) > (link.checkedAt ?? 0)) && { unsure: true } });

  /** Compares the links of one artifact at once, or only the one to this server, or takes a round through all that nobody has compared for a while. An account that cannot be asked now is left out for the rest of the round. */
  function look(slug = "", baseUrl = "") {
    const end = life.signal, key = slug + baseUrl, about = (link: Link) => !baseUrl || link.baseUrl === baseUrl;
    if (waiting.has(key)) return looking;
    waiting.add(key);
    async function round() {
      if (slug) await pause(Math.max(0, ...linksOf(slug).filter(about).map(link => (looked.get(idOf(link)) ?? 0) + rest / 60 - Date.now())));
      if (end.aborted) return;
      waiting.delete(key);
      if (!await links()) return;
      await refresh();
      const silent = new Set<string>();
      for (const link of (engine?.list(slug || undefined) ?? []).filter(about)) {
        const id = idOf(link), account = JSON.stringify([link.baseUrl, link.accountId]);
        if (!engine || end.aborted) return;
        // A comparison can bring an artifact back that was gone. Only the window does that, because it says so.
        if (link.state === "gone-there") continue;
        if (!link.here || silent.has(account) || runs.has(link.here) || !slug && Date.now() - (looked.get(id) ?? 0) < rest) continue;
        looked.set(id, Date.now());
        const now = await engine.check(targetOf(link), patient()).catch(() => { silences.set(id, Date.now()); return null; });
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

  /** The same for an artifact on the page of a server, if its account has it here. */
  async function lookThere(placeId: string, there: string) {
    if (!await links()) return;
    await refresh().catch(() => {});
    const place = known.find(({ id }) => id === placeId);
    if (!place) return;
    const link = linkFrom({ ...place, there });
    if (link?.here && same(link, place)) await look(link.here, link.baseUrl);
  }

  function view(): MoveView | null {
    if (!shown) return null;
    const { slug, at, title, versions, target, here, there, comparing, from, onServer } = shown, about = aboutOf(shown);
    const run = runs.get(slug), base = { title, versions, ...onServer && { onServer } }, { target: _, gone: _gone, seen: _seen, here: counted, move, ...ended } = endings.get(slug) ?? {}, ending = "is" in ended ? ended : undefined;
    // The window about a problem says no new number, so its button is about the same versions as the press before.
    const again = (press: Press): Press => ({ ...press, here: counted ?? press.here });
    if (at === "loading") return { ...base, at };
    if (at === "file" || at === "library") return { ...base, at: "problem", ending: { is: at } };
    const place = about && { place: placeOf(about)?.id, server: nameOf(about, "title"), account: placeOf(about)?.account };
    if (run) return { ...base, ...place, server: nameOf(run.target, "title"), at: "run", move: run.move, n: run.n, total: run.total };
    const rival = from && rivalOf(from);
    if (rival) return { ...base, ...place, at: "problem", move: "first-get", ending: { is: "other-gets", account: placeOf(rival.target)?.account } };
    if (from) return { ...base, ...place, at: ending && isProblem(ending) ? "problem" : "get", move: "first-get", ending, press: { move: "first-get", place: place?.place } };
    if (problemOf(slug)) return { ...base, ...place, at: "problem", move, ending, press: about && again(pressOf(linkOf(about), about, here?.id)) };
    if (at === "links") return { ...base, at, links: linksOf(slug).map(link => ({ state: link.state, server: nameOf(link, "title"), account: placeOf(link)?.account })), more: free(slug).length > 0 };
    if (at === "choose") return { ...base, at, places: free(slug).map(({ id, server, title = server, account, signedIn }) => ({ id, server: title, account, signedIn })), ending, press: pressOf(undefined, undefined, here?.id) };
    const link = target && linkOf(target);
    if (!link) return { ...base, at: "loading" };
    const { state, notSent, maySend, checkedAt } = link;
    // The engine asks no server about a first Send that has nothing there. So the app says itself whether the account can go on.
    const out = !link.pair && (shown.signedOut || !placeOf(link)?.signedIn), notChecked = out ? "signed-out" : !link.pair && link.notChecked === "signed-out" ? undefined : link.notChecked;
    // The person chooses about what the window says, so both must be the same version.
    const blind = isChoice(link) && there?.id !== link.latestThere;
    return { ...base, ...place, at, link: { state, notSent, maySend, notChecked, checkedAt, there: !!link.pair }, comparing, here: here && { at: here.at }, there: blind || !there ? undefined : { at: there.at, by: there.by }, more: free(slug).length > 0, move, ending, press: blind ? undefined : pressOf(link, link, here?.id) };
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
    look: (slug?: string) => look(slug),
    lookThere,
    show: (slug: string) => show(slug),
    showThere,
    view,
    close() {
      if (shown && !runs.has(shown.slug)) endings.delete(shown.slug);
      shown = null;
      changed();
    },
    /** Starts a move with this account, which the person has chosen or which the button was about. If the window is about something else now than its button said, nothing starts, and the window shows what is. */
    begin(move: Press["move"], state?: Link["state"], placeId?: string, seen?: string, here?: string, skip?: string) {
      if (!shown || shown.at === "loading" || shown.at === "file" || shown.at === "library") return;
      const { from } = shown;
      if (from) {
        if (move === "first-get" && placeId && placeOf(from)?.id === placeId) firstGet(shown.slug, shown.target!, from);
        return changed();
      }
      if (move === "first-get") return changed();
      const { slug, versions, at } = shown, about = aboutOf(shown), place = known.find(({ id }) => id === placeId);
      if (!place || !(about ? same(about, place) : at === "choose" && free(slug).includes(place))) return changed();
      const to = { here: slug, baseUrl: place.baseUrl, accountId: place.accountId };
      const link = linkOf(to), now = pressOf(link, undefined, shown.here?.id);
      if (now.state !== state || now.seen !== seen || (now.seen === undefined ? now.move !== move : move !== "take" && !(move === "keep" && link?.maySend))) {
        if (!runs.has(slug)) {
          endings.delete(slug);
          // The engine would say the same.
          if (seen !== undefined && now.seen !== undefined && now.seen !== seen) endings.set(slug, { is: "moved-on" });
        }
        return changed();
      }
      if (now.here !== here) {
        if (!runs.has(slug)) endings.set(slug, comes(move) ? { is: "changed-here" } : { is: "newer-here" });
        return changed();
      }
      // While a comparison still runs, the engine asks once more before it writes, and a first Send never adds to an artifact that is there.
      begin(to, move, move === "get" ? 1 : move === "take" ? 2 : link?.pair && move !== "new" ? link.notSent ?? 1 : versions, seen, skip, here);
      // The window shows the move, whatever it was about before.
      if (runs.has(slug)) shown.target = to;
      changed();
    },
    /** Sends on without the version that this window says was refused. */
    skip(state?: Link["state"], placeId?: string, id?: string) {
      const ending = shown && endings.get(shown.slug), about = shown && aboutOf(shown);
      if (!ending || !about || !("skip" in ending) || typeof ending.skip !== "object" || ending.skip.id !== id) return changed();
      const link = linkOf({ ...about, here: shown!.slug }), chose = isChoice(link);
      this.begin(chose ? "keep" : pressOf(link).move, state, placeId, chose ? ending.seen : undefined, ending.here ?? link?.latestHere, id);
    },
    stop() { if (shown) runs.get(shown.slug)?.control.abort(); },
    async compare() {
      if (!shown) return;
      if (shown.again) return shown.again();
      if (shown.at === "file" || shown.at === "library") return show(shown.slug);
      endings.delete(shown.slug);
      changed();
      await compare(shown);
    },
    /** Picks one of the servers in the window, or none to choose another one. */
    async pick(index?: number) {
      const mine = shown;
      if (!mine || runs.has(mine.slug)) return;
      if (mine.from) {
        // The artifact here, with the account that it belongs to.
        const link = linkFrom(mine.from);
        return link?.here ? show(link.here, targetOf(link), true) : mine.again!();
      }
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
    /** The artifact here that the window is about. */
    here() {
      if (!shown?.from) return shown?.slug;
      const ending = endings.get(shown.slug);
      if (ending?.is === "other-account" && !ending.account) return linkFrom(shown.from)?.here;
    },
    /** Where the artifact of the window is on its server. */
    there() {
      const link = shown?.target && linkOf(shown.target);
      return link?.there ? { ...targetOf(link), there: link.there, id: placeOf(link)?.id } : undefined;
    },
    /** One word for each artifact here that is also on a server, or on its way there. */
    words(): Record<string, Word> {
      const words: Record<string, Word> = {};
      for (const link of (engine?.list() ?? []).sort(byNeed)) if (link.here && link.state) words[link.here] ??= wordOf(link, nameOf(link));
      for (const [slug, { target, move, n, total }] of runs) if (target.here) words[slug] = { server: nameOf(target), move, n, total };
      return words;
    },
    /** The same for the page of a server, by its own artifacts, and only those that this account has here. */
    wordsThere(account: Account): Record<string, Word> {
      const words: Record<string, Word> = {}, server = nameOf(account);
      for (const link of engine?.list() ?? []) if (link.there && link.here && link.state && same(link, account)) words[link.there] = wordOf(link, server);
      for (const { target, there = linkOf(target)?.there, move, n, total } of runs.values()) if (there && same(target, account)) words[there] = { server, move, n, total };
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
