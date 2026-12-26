import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RequestError } from "@reslope/connections/requests";
import { translatorFor } from "@reslope/contracts/i18n";
import type { Published } from "@reslope/ui/upload/core/publish";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { replaceFile } from "../store";
import { contentOf, history, readSite, type Artifact, type Ask, type Version } from "./content";
import { classifyRefusal, jobResult, publish, type Creation } from "./publish";

export interface Account { baseUrl: string; accountId: string }
export interface Target extends Account { here: string }
export interface Source extends Account { there: string }
export interface Link extends Target {
  /** Pass back the version shown when the person chose a side. */
  latestThere?: string;
  /** The newest local version that the state and `notSent` are about. Pass it back as `seenHere`. */
  latestHere?: string;
  /** The independent copy made by Take theirs. */
  savedHere?: string;
  there?: string;
  pair?: { here: string; there: string };
  state?: "same" | "not-sent" | "newer-there" | "both-changed" | "unknown-here" | "gone-there";
  checkedAt?: number;
  notSent?: number;
  maySend?: boolean;
  notChecked?: "offline" | "signed-out" | "busy";
}
export interface SendOptions {
  skip?: string;
  /** The newest local version shown to the person. With a newer one here, nothing is written and the link comes back as it is now. */
  seenHere?: string;
  signal?: AbortSignal;
  progress?(n: number, total: number): void;
}
// "here" is the local version being sent or saved, or the parent of the incoming version.
// "there" pins the server version read by Get or explicitly accepted for Keep mine.
interface Transfer {
  here: string;
  there?: string;
  to?: "library" | "backup";
}
interface RecordOfLink {
  link: Link;
  creating?: Creation;
  savedVersion?: string;
  refused?: string;
  skipped?: string; // Before the first successful creation there is no pair to advance.
  pending?: Transfer & { signature: string; job?: string };
  /** A creation that its side did not know when asked. It may still arrive, so the same creation uses its key again. */
  late?: Pick<RecordOfLink, "creating" | "pending">;
}

// Until the first Get has a local slug, the server artifact identifies its journal.
const key = ({ here, baseUrl, there }: Link) => JSON.stringify([here || [there], baseUrl]);
const missing = (error: unknown) => [403, 404].includes(Object(error).status);
class LibraryFailure extends Error {}
export function reason(error: unknown): Link["notChecked"] {
  if (error instanceof RequestError) {
    const { reason } = error.failure;
    return reason === "busy" || reason === "offline" ? reason : "signed-out";
  }
  const { status } = Object(error);
  if (status === 401) return "signed-out";
  if (status === 429) return "busy";
  if (status >= 500 || error instanceof UploadProblem && error.kind === "unknown") return "offline";
}

function state(link: Link, here: number, there: boolean) {
  link.state = here < 0 ? "unknown-here" : here ? there ? "both-changed" : "not-sent" : there ? "newer-there" : "same";
  link.notSent = here < 0 ? undefined : here;
  link.checkedAt = Date.now();
  delete link.notChecked;
}

function advance(record: RecordOfLink, result: Published) {
  const { link, pending } = record;
  if (!pending) throw new Error("Missing transfer checkpoint");
  if (pending.to === "backup") {
    record.savedVersion = pending.here;
    link.savedHere = result.slug;
  } else if (pending.to === "library") {
    link.here = result.slug;
    link.latestHere = result.versionId;
    link.pair = { here: result.versionId, there: pending.there! };
  } else {
    link.there = result.slug;
    link.latestThere = result.versionId;
    link.pair = { here: pending.here, there: result.versionId };
  }
  delete record.pending;
  delete record.creating;
  delete record.late;
  delete record.refused;
  delete record.skipped;
}

/** Leaves no half of a surrogate pair. */
const cut = (title: string, length: number) => title.slice(0, length).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();

function creation({ title, description, details }: Artifact, to: Transfer["to"]): Creation {
  if (to === "backup") {
    const t = translatorFor("en");
    const suffix = " " + t("(my version)");
    // The server renames to at most 120 units, and creates with at most 500.
    title = cut(title, 120 - suffix.length) + suffix;
  } else title = cut(title, 500);
  return { key: randomUUID(), metadata: { title, description: description ?? undefined, tags: details.tags } };
}

/** An unfinished job may have committed while the app was closed. The operation outlives its upload. */
async function settle(record: RecordOfLink, ask: Ask, signal?: AbortSignal) {
  const { pending, creating } = record;
  if (!pending) return;
  if (pending.job) {
    try {
      const job = await jobResult(ask, pending.job, signal);
      if (creating && job) { advance(record, job); return; }
    } catch (error) {
      if (!missing(error) && Object(error).status !== 410) throw error;
    }
  }
  if (!creating) return;
  const operation = await ask("/api/v1/operations/" + encodeURIComponent(creating.key));
  if (operation.ok) {
    const { status, result, upload } = await operation.json() as { status: string; result?: Published; upload?: { status: string } };
    if (result?.slug && result.versionId) { advance(record, result); return; }
    // A failed package retains its operation lease until the upload expires.
    if (status !== "retryable" && status !== "failed" && upload?.status !== "failed")
      throw new UploadProblem("unknown", "Could not confirm creation");
  } else if (![403, 404, 410].includes(operation.status)) {
    throw Object.assign(new Error("Could not confirm creation"), { status: operation.status });
  }
  // A creation has no destination slug to inspect. Only a missing request may still arrive late.
  delete record.pending;
  delete record.creating;
  delete record.late;
  if (operation.status === 404) record.late = { pending, creating };
}

async function matches(ask: Ask, slug: string, kind: Artifact["kind"], [head, previous]: Version[], expected: string, signature: string) {
  return previous?.id === expected && head.number === previous.number + 1 &&
    (await contentOf(ask, slug, kind, head)).signature === signature;
}

/** The paired version must be the immediate predecessor. Matching an older edition would silently skip somebody's work. */
async function check(record: RecordOfLink, versions: Version[], ask: Ask, mac: Ask) {
  const { link, pending } = record, slug = link.there!, pair = link.pair!;
  const parent = pending?.to === "library" ? versions.findIndex(v => v.id === pending.here) : -1;
  if (pending && parent > 0) {
    const local = await readSite(mac, link.here);
    if (await matches(mac, link.here, local.kind, versions.slice(parent - 1), pending.here, pending.signature))
      advance(record, { slug: link.here, versionId: versions[parent - 1].id });
  }
  let count = versions.findIndex(version => version.id === link.pair!.here);
  let site: Artifact;
  try { site = await readSite(ask, slug); }
  catch (error) {
    if (!missing(error)) throw error;
    state(link, count, false);
    link.state = "gone-there";
    link.maySend = false;
    return;
  }
  link.maySend = site.permissions.canEditContent === true;
  const newest = link.latestThere = site.version.id;
  const sent = pending && !pending.to ? versions.findIndex(v => v.id === pending.here) : -1;
  if (pending && sent >= 0 && (pending.there || sent === count - 1) && newest !== (pending.there ?? pair.there) && link.maySend) {
    const remote = await history(ask, slug);
    // Somebody may have published on top of it since.
    const sentThere = remote.findIndex(v => v.id === (pending.there ?? pair.there)) - 1;
    if (remote[0]?.id === newest && sentThere >= 0 &&
      await matches(ask, slug, site.kind, remote.slice(sentThere), pending.there ?? pair.there, pending.signature)) {
      advance(record, { slug, versionId: remote[sentThere].id });
      link.latestThere = newest;
      count = sent;
    }
  }
  // While the expected parent is still the newest version, the unanswered write may yet arrive.
  if (record.pending && (record.pending.to ? versions[0]?.id !== pending!.here : newest !== (pending!.there ?? pair.there))) delete record.pending;
  state(link, count, newest !== link.pair!.there);
  return site;
}

type Move = "first" | "send" | "check" | "split" | "first-get" | "get" | "take" | "keep";
// "automatic" marks a check that the person did not ask for.
type Options = SendOptions & { seen?: string; automatic?: boolean };

/** One instance per running library. Local requests take paths, each account's requests take full addresses. */
export async function createLinks(library: string, local: Ask, forAccount: (account: Account) => Ask | undefined) {
  const path = join(library, "links.json");
  const contents = await readFile(path, "utf8").catch(error => {
    if (error.code === "ENOENT") return "[]";
    throw error;
  });
  let records: RecordOfLink[] = JSON.parse(contents);
  if (!Array.isArray(records) || records.some(item => {
    const link = item?.link;
    return !link || typeof link.here !== "string" || typeof link.baseUrl !== "string" || typeof link.accountId !== "string";
  })) throw new Error("Invalid links file");
  const running = new Map<string, { action: Move; accountId: string; work: Promise<Link | undefined> }>();
  let writing = Promise.resolve();
  const life = new AbortController();

  // Each move edits its own copy. Serialize just the replacement of the shared file.
  function save(id: string, record?: RecordOfLink) {
    const saved = writing.then(async () => {
      const next = records.filter(item => key(item.link) !== id);
      // After a lost first Get the local artifact may already have a link of its own.
      const taken = record && next.some(item => key(item.link) === key(record.link));
      if (record && !taken) next.push(structuredClone(record));
      // Somebody can have put a backup in its place since.
      life.signal.throwIfAborted();
      await replaceFile(path, JSON.stringify(next));
      records = next;
      if (taken) throw Object.assign(new Error("Already linked to another artifact"), { code: "already-linked" });
    });
    writing = saved.catch(() => {});
    return saved;
  }

  async function run(move: Move, target: Link, { signal, progress, seen, seenHere, skip, automatic }: Options): Promise<Link | undefined> {
    if (move === "first-get" && !target.here) {
      // A first Send with a lost answer may already link this server artifact.
      for (const { link, creating, pending } of records) {
        if (!creating || !pending || pending.to || link.baseUrl !== target.baseUrl || link.accountId !== target.accountId) continue;
        const checked = await checkLink(link, signal, true);
        if (checked?.notChecked) return { ...target, notChecked: checked.notChecked };
      }
      target = resolveSource({ ...target, there: target.there! });
      if (target.here) return checkLink(target, signal);
    }
    const id = key(target), existing = records.find(item => key(item.link) === id);
    if (existing && existing.link.accountId !== target.accountId) throw Object.assign(new Error("Linked to a different account"), { code: "wrong-account" });
    if (move === "split") { await save(id); return; }
    if (!existing && move !== "first" && move !== "first-get") return;
    if (skip !== undefined && skip !== existing?.refused) return structuredClone(existing?.link);
    // First Send can create a replacement, but only a fresh Send can append to a recovered link.
    const checkOnly = move === "first" ? !!existing?.link.pair
      : (move === "send" || move === "keep") && existing?.link.state === "gone-there";
    const { here, baseUrl, accountId } = target;
    const record: RecordOfLink = structuredClone(existing ?? { link: { here, baseUrl, accountId, there: target.there } });
    const { link } = record;
    // Keep the old link with the new operation key until the replacement is confirmed.
    let replaced: Link | undefined;
    const persist = () => save(id, !link.pair && replaced ? { ...record, link: replaced } : record);
    const there = forAccount({ baseUrl, accountId });
    const server: Ask = async (path, init) => {
      signal?.throwIfAborted();
      if (!there) throw new RequestError({ ok: false, reason: "signed-out" });
      const answer = await there(baseUrl + path, { ...init, signal }).catch(error => {
        if (init?.method === "POST" && error instanceof RequestError && !error.unconfirmed) {
          delete record.pending;
          delete record.creating;
        }
        if (error instanceof TypeError) throw new RequestError({ ok: false, reason: "offline" }, init?.method === "POST");
        throw error;
      });
      if ([401, 429].includes(answer.status)) throw Object.assign(new Error("Request refused"), { status: answer.status });
      return answer;
    };
    const mac: Ask = async (path, init) => {
      signal?.throwIfAborted();
      try {
        const answer = await local(path, { ...init, signal });
        // publish translates a storage refusal into a named error for the affected version.
        if (answer.status === 507 && init?.method === "POST") return answer;
        if ([401, 429].includes(answer.status) || answer.status >= 500) {
          throw Object.assign(new Error("Library request failed"), { status: answer.status });
        }
        return answer;
      } catch (cause) {
        if (init?.method === "POST" && cause instanceof RequestError && !cause.unconfirmed && record.pending?.to) {
          delete record.pending;
          delete record.creating;
          await persist();
        }
        throw new LibraryFailure("Library request failed", { cause });
      }
    };
    let version: Version | undefined, outgoing: number[] | undefined, again = false;
    async function transfer(site: Artifact, next: Version, pending: Transfer,
      destination?: { slug: string; expected: string }, kindThere?: Artifact["kind"]) {
      version = next;
      again = !!record.pending && record.pending.here === pending.here && record.pending.to === pending.to;
      const receiving = pending.to === "library";
      const from = receiving ? server : mac, to = pending.to ? mac : server;
      // A single page created in parts is a one-file site on the other side.
      const kind = site.kind === "single" && kindThere === "folder" ? "folder" : site.kind;
      const { content, capabilities, signature } = await contentOf(from, receiving ? link.there! : link.here, kind, next);
      // A local checkpoint can survive a failed library request. Clear the prior server warning only on success.
      if (to === mac && existing?.link.notChecked) link.notChecked = existing.link.notChecked;
      if (!destination) {
        const { pending: last, creating } = record.late ?? {};
        record.creating = last && last.to === pending.to && last.here === pending.here && last.there === pending.there
          ? creating : creation(site, pending.to);
      }
      outgoing = to === server ? content.files.map(({ file }) => file.size) : undefined;
      const result = await publish(to, accountId, { content, capabilities, version: destination, title: record.creating?.metadata.title },
        record.creating, async job => {
          record.pending = { ...pending, signature, job };
          await persist();
        }, signal);
      advance(record, result);
      return result.kind;
    }
    async function finish() {
      await persist();
      return !link.pair && replaced ? replaced : link;
    }
    try {
      await settle(record, record.pending?.to ? mac : server, signal);
      const versions = !link.here ? [] : await history(mac, link.here).catch(error => {
        if (link.pair && missing(error)) return [];
        throw error;
      });
      const keep = move === "keep", take = move === "take", changedHere = seenHere !== undefined && seenHere !== versions[0]?.id;
      let remote: Artifact | undefined;
      if (link.pair) {
        remote = await check(record, versions, server, mac);
        link.latestHere = versions[0]?.id;
        // Only the person may reopen a gone artifact. Otherwise their next Send would reach it unannounced.
        if (automatic && existing?.link.state === "gone-there" && link.there === existing.link.there) {
          link.state = "gone-there";
          link.maySend = false;
        }
        // Keep choices while retrying one replacement, never across a change of destination.
        if ((link.state === "gone-there") !== (existing?.link.state === "gone-there")) {
          delete record.refused;
          delete record.skipped;
        }
        if (changedHere) return finish();
        if (move === "first" && link.state === "gone-there") {
          // Save this state first. If the replacement stops and access returns, Send must not reach the old artifact.
          await persist();
          replaced = structuredClone(link);
          delete link.there;
          delete link.pair;
          delete link.latestThere;
          delete record.pending;
        } else if (checkOnly) return finish();
        else if (take || keep) {
          if (!versions.length || seen !== link.latestThere || (link.state !== "both-changed" && link.state !== "unknown-here")) return finish();
        } else if (move === "get") {
          if (link.state !== "newer-there") return finish();
        } else if ((move !== "send" && move !== "first") || link.state !== "not-sent") return finish();
        if ((move === "send" || move === "first" || keep) && link.pair && !link.maySend) return finish();
      } else if (link.there ? move !== "first-get" : move !== "first" && move !== "send") {
        delete link.notChecked;
        return finish();
      }

      if (move === "first-get" || move === "get" || take) {
        remote ??= await readSite(server, link.there!);
        link.latestThere = remote.version.id;
        link.maySend = remote.permissions.canEditContent === true;
        const newest = (await history(server, link.there!))[0];
        if (!newest || newest.id !== link.latestThere) throw new Error("Cannot confirm the latest server version");
        const localSite = link.here ? await readSite(mac, link.here) : undefined;
        const saved = take && record.savedVersion === versions[0].id && link.savedHere &&
          await readSite(mac, link.savedHere).catch(error => { if (!missing(error)) throw error; });
        if (take && !saved) {
          await transfer(localSite!, versions[0], { here: versions[0].id, to: "backup" });
          await persist();
        }
        const destination = link.pair && { slug: link.here, expected: versions[0].id };
        progress?.(1, 1);
        await transfer(remote, newest, { here: destination?.expected ?? "", there: newest.id, to: "library" }, destination, localSite?.kind);
        state(link, 0, false);
        return finish();
      }
      const site = await readSite(mac, here);
      // Only a missing local pair leaves the number of unsent versions unknown.
      const count = link.pair ? link.notSent ?? 1 : record.skipped ? versions.findIndex(v => v.id === record.skipped) : versions.length;
      if (count < 0) { state(link, -1, false); return finish(); }
      const queue = versions.slice(0, count).reverse();
      if (!link.pair) {
        link.state = "not-sent";
        link.notSent = count;
        link.latestHere = versions[0]?.id;
        // Nothing of a new link is there yet, so there is nothing to keep.
        if (changedHere) return existing && finish();
      }
      if (skip !== undefined) {
        if (skip !== record.refused || queue.length < 2 || queue[0].id !== skip || record.pending) return finish();
        queue.shift();
        if (link.pair) link.pair.here = skip;
        else record.skipped = skip;
        delete record.refused;
        link.notSent = queue.length;
        await persist();
      }
      let kindThere = remote?.kind;
      for (const [index, next] of queue.entries()) {
        progress?.(index + 1, queue.length);
        const accepted = index === 0 ? seen : undefined;
        const destination = link.pair && { slug: link.there!, expected: accepted ?? link.pair.there };
        kindThere = await transfer(site, next, { here: next.id, there: accepted }, destination, kindThere);
        link.maySend = true;
        state(link, queue.length - index - 1, false);
        await persist();
      }
      return link;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof LibraryFailure) throw error;
      // `pending` can still be an unconfirmed Take while the app already sends.
      if (error instanceof UploadProblem && error.kind === "unknown" && !outgoing && record.pending?.to) throw error;
      if (error instanceof UploadProblem && error.kind === "conflict") {
        // An unconfirmed earlier try can have landed meanwhile, and the check knows it by what is pending. Without one, equal content is somebody else's.
        if (again) delete record.pending?.job;
        else delete record.pending;
        if (seen || again) {
          await persist();
          return run("check", target, { signal, automatic: true });
        }
        link.state = "both-changed";
      } else {
        const why = reason(error);
        if (!why) {
          if (error instanceof UploadProblem) {
            const pending = record.pending, job = pending?.job;
            // A package can fail after creating its artifact, for example while setting metadata.
            if (record.creating && record.pending?.job) {
              delete record.pending.job;
              await settle(record, record.pending.to ? mac : server, signal);
            }
            delete record.pending;
            delete record.creating;
            delete record.late;
            // Only a job recovered on restart needs its direction and version from the journal.
            if (!version && pending && !pending.to) {
              version = (await history(mac, here)).find(v => v.id === pending.here);
              outgoing = [];
            }
            if (outgoing && version) {
              delete record.refused;
              await classifyRefusal(server, error, version, outgoing);
              if ("reason" in error) {
                Object.assign(error, { id: version.id });
                if (error.reason === "too-large") record.refused = version.id;
              }
            }
            if (link.pair || record.refused || record.skipped) await persist();
            else if (error.kind === "refused" || error.kind === "quota") await save(id, replaced && { link: replaced });
            // Otherwise a retry on the server could still publish it, beside the next try of the app.
            if (job) await (pending.to ? mac : server)("/api/v1/uploads/" + encodeURIComponent(job), { method: "DELETE" }).catch(() => {});
            throw Object.assign(error, { version: version?.number });
          }
          throw error;
        }
        link.notChecked = why;
        if (replaced && !link.pair) {
          // Do not check the old artifact by itself: with access back, the next Send would reach it.
          replaced.notChecked = why;
          await persist();
          return replaced;
        }
      }
      await persist();
      // An uncertain write warrants one read-only check, never another publication.
      if (version && record.pending && link.notChecked === "offline") return run("check", target, { signal, automatic: true });
      return link;
    }
  }

  function resolveSource(source: Source) {
    const item = records.find(({ link }) => link.baseUrl === source.baseUrl && link.there === source.there);
    return { ...source, here: item?.link.here ?? "" };
  }

  function move(action: Move, target: Link, options: Options = {}): Promise<Link | undefined> {
    const id = key(target), current = running.get(id);
    if (current?.action === action && current.accountId === target.accountId) return current.work;
    const signal = options.signal ? AbortSignal.any([options.signal, life.signal]) : life.signal, start = () => run(action, target, { ...options, signal })
      .catch(error => { throw error instanceof LibraryFailure ? error.cause : error; });
    const work = (current ? current.work.then(start, start) : start()).finally(() => {
      if (running.get(id)?.work === work) running.delete(id);
    });
    running.set(id, { action, accountId: target.accountId, work });
    return work;
  }

  const checkLink = (target: Target, signal?: AbortSignal, automatic = false) => move("check", target, { signal, automatic });
  return {
    /** Without an artifact: all links, in one call. */
    list: (here?: string) => records.filter(item => here === undefined || item.link.here === here).map(item => structuredClone(item.link)),
    check: (target: Target, signal?: AbortSignal) => checkLink(target, signal),
    firstGet: (source: Source, options?: SendOptions) => move("first-get", resolveSource(source), options),
    get: (target: Target, options?: SendOptions) => move("get", target, options),
    keepMine: (target: Target, seen: string, options?: SendOptions) => move("keep", target, { ...options, seen }),
    takeTheirs: (target: Target, seen: string, options?: SendOptions) => move("take", target, { ...options, seen }),
    firstSend: (target: Target, options?: SendOptions) => move("first", target, options),
    send: (target: Target, options?: SendOptions) => move("send", target, options),
    splitOff: (target: Target) => move("split", target),
    /** Stops all moves. The file is never written again once this has resolved, also if an answer comes late. */
    close() {
      life.abort();
      return writing;
    },
  };
}
