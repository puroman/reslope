import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RequestError } from "@reslope/connections/requests";
import type { Published } from "@reslope/ui/upload/core/publish";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { replaceFile } from "../store";
import { contentOf, history, metadata, read, type Artifact, type Ask, type Version } from "./content";
import { jobResult, publish, type Creation } from "./publish";

export interface Account { baseUrl: string; accountId: string }
export interface Target extends Account { here: string }
export interface Link extends Target {
  there?: string;
  pair?: { here: string; there: string };
  state?: "same" | "not-sent" | "newer-there" | "both-changed" | "unknown-here" | "gone-there";
  checkedAt?: number;
  notSent?: number;
  maySend?: boolean;
  notChecked?: "offline" | "signed-out" | "busy";
}
export interface SendOptions { signal?: AbortSignal; progress?(n: number, total: number): void }
interface RecordOfLink {
  link: Link;
  creating?: Creation;
  pending?: { here: string; signature: string; job?: string };
}

const key = ({ here, baseUrl }: Target) => JSON.stringify([here, baseUrl]);
const missing = (error: unknown) => [403, 404].includes(Object(error).status);
class LibraryFailure extends Error {}
function reason(error: unknown): Link["notChecked"] {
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

function advance(record: RecordOfLink, here: string, result: Published) {
  record.link.there = result.slug;
  record.link.pair = { here, there: result.versionId };
  delete record.pending;
  delete record.creating;
}

/** The server remembers a creation longer than the upload core keeps its unfinished transfers. */
async function findCreation(record: RecordOfLink, ask: Ask, signal?: AbortSignal) {
  const { pending, creating } = record;
  if (!pending || !creating) return;
  const job = pending.job && await jobResult(ask, pending.job, signal).catch(error => {
    if (!missing(error)) throw error;
  });
  if (job) return advance(record, pending.here, job);
  const operation = await ask("/api/v1/operations/" + encodeURIComponent(creating.key));
  if (operation.status === 404) return;
  if (!operation.ok) throw Object.assign(new Error("Could not confirm creation"), { status: operation.status });
  const { result } = await operation.json() as { result?: Published };
  if (result?.slug && result.versionId) advance(record, pending.here, result);
}

/** The paired version must be the immediate predecessor. Matching an older edition would silently skip somebody's work. */
async function check(record: RecordOfLink, versions: Version[], ask: Ask, signal?: AbortSignal) {
  const { link, pending } = record, slug = link.there!, pair = link.pair!;
  let count = versions.findIndex(version => version.id === pair.here);
  if (pending?.job) {
    try { await jobResult(ask, pending.job, signal); }
    catch (error) {
      if (!missing(error) && !(error instanceof UploadProblem)) throw error;
      if (error instanceof UploadProblem) delete record.pending;
    }
  }
  let site: Artifact;
  try { site = await read(ask, metadata(slug)); }
  catch (error) {
    if (!missing(error)) throw error;
    state(link, count, false);
    link.state = "gone-there";
    link.maySend = false;
    return;
  }
  link.maySend = site.permissions.canEditContent === true;
  const newest = site.version.id;
  if (record.pending && count > 0 && versions[count - 1].id === pending?.here && newest !== pair.there && link.maySend) {
    const [head, previous] = await history(ask, slug);
    if (head.id === newest && previous?.id === pair.there && head.number === previous.number + 1 &&
        (await contentOf(ask, slug, site.kind, head)).signature === pending.signature) {
      advance(record, pending.here, { slug, versionId: newest });
      count--;
    }
  }
  state(link, count, newest !== link.pair!.there);
  return site.kind;
}

type Move = "first" | "send" | "check" | "split";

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

  // Each move edits its own copy. Serialize just the replacement of the shared file.
  function save(id: string, record?: RecordOfLink) {
    const saved = writing.then(async () => {
      const next = records.filter(item => key(item.link) !== id);
      if (record) next.push(structuredClone(record));
      await replaceFile(path, JSON.stringify(next));
      records = next;
    });
    writing = saved.catch(() => {});
    return saved;
  }

  async function run(move: Move, target: Target, { signal, progress }: SendOptions): Promise<Link | undefined> {
    const id = key(target), existing = records.find(item => key(item.link) === id);
    if (existing && existing.link.accountId !== target.accountId) throw Object.assign(new Error("Linked to a different account"), { code: "wrong-account" });
    if (move === "split") { await save(id); return; }
    if (!existing && move !== "first") return;
    // First Send can create a replacement, but only a fresh Send can append to a recovered link.
    const checkOnly = move === "first" ? !!existing?.link.pair : existing?.link.state === "gone-there";
    const { here, baseUrl, accountId } = target;
    const record: RecordOfLink = structuredClone(existing ?? { link: { here, baseUrl, accountId } });
    const { link } = record;
    // Keep the old link with the new operation key until the replacement is confirmed.
    let replaced: Link | undefined;
    const persist = () => save(id, !link.pair && record.creating && replaced ? { ...record, link: replaced } : record);
    const there = forAccount({ baseUrl, accountId });
    const server: Ask = async (path, init) => {
      signal?.throwIfAborted();
      if (!there) throw new RequestError({ ok: false, reason: "signed-out" });
      const answer = await there(baseUrl + path, { ...init, signal }).catch(error => {
        if (init?.method === "POST" && error instanceof RequestError && !error.unconfirmed) delete record.pending;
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
        if ([401, 429].includes(answer.status) || answer.status >= 500) {
          throw Object.assign(new Error("Library request failed"), { status: answer.status });
        }
        return answer;
      } catch (cause) { throw new LibraryFailure("Library request failed", { cause }); }
    };
    let version: Version | undefined;
    try {
      const versions = await history(mac, here).catch(error => {
        if (link.pair && missing(error)) return [];
        throw error;
      });
      if (record.creating) version = versions.at(-1);
      await findCreation(record, server, signal);
      let kindThere: Artifact["kind"] | undefined;
      if (link.pair) {
        kindThere = await check(record, versions, server, signal);
        // A recovered target must never receive the private replacement or inherit its key.
        if (record.creating && link.state !== "gone-there") {
          delete record.creating;
          delete record.pending;
        }
        if (move === "first" && link.state === "gone-there") {
          // Save this state first. If the replacement stops and access returns, Send must not reach the old artifact.
          await persist();
          replaced = structuredClone(link);
          delete link.there;
          delete link.pair;
          delete record.pending;
        } else if (move === "check" || checkOnly || link.state !== "not-sent" || !link.maySend) {
          await persist();
          return link;
        }
      }
      if (move === "check") return link;
      const site = await read<Artifact>(mac, metadata(here));
      const queue = versions.slice(0, link.pair ? link.notSent : versions.length).reverse();
      if (!link.pair) {
        if (record.pending && record.pending.here !== queue[0]?.id) {
          state(link, -1, false);
          await persist();
          return link;
        }
        record.creating ??= { key: randomUUID(), metadata: { title: site.title, description: site.description ?? undefined, tags: site.details.tags } };
      }
      for (const [index, next] of queue.entries()) {
        version = next;
        progress?.(index + 1, queue.length);
        // A single page created in parts is a one-file site there. Its next versions must keep that shape.
        const kind = site.kind === "single" && kindThere === "folder" ? "folder" : site.kind;
        const { content, capabilities, signature } = await contentOf(mac, here, kind, next);
        const destination = link.pair && { slug: link.there!, expected: link.pair.there };
        const result = await publish(server, accountId, { content, capabilities, version: destination, title: record.creating?.metadata.title },
          record.creating, async job => {
            record.pending = { here: next.id, signature, job };
            await persist();
          }, signal);
        kindThere = result.kind;
        advance(record, next.id, result);
        link.maySend = true;
        state(link, queue.length - index - 1, false);
        await persist();
      }
      return link;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof LibraryFailure) throw error.cause;
      if (error instanceof UploadProblem && error.kind === "conflict") {
        delete record.pending;
        link.state = "both-changed";
      } else {
        const why = reason(error);
        if (!why) {
          if (error instanceof UploadProblem) {
            // A package can fail after creating its artifact, for example while setting metadata.
            if (record.creating && record.pending?.job) {
              delete record.pending.job;
              await findCreation(record, server, signal);
            }
            delete record.pending;
            delete record.creating;
            if (link.pair) await persist();
            else if (error.kind === "refused" || error.kind === "quota") await save(id, replaced && { link: replaced });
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
      if (move !== "check" && record.pending && link.notChecked === "offline") return run("check", target, { signal });
      return link;
    }
  }

  function move(action: Move, target: Target, options: SendOptions = {}) {
    const id = key(target), current = running.get(id);
    if (current?.action === action && current.accountId === target.accountId) return current.work;
    const start = () => run(action, target, options);
    const work = (current ? current.work.then(start, start) : start()).finally(() => {
      if (running.get(id)?.work === work) running.delete(id);
    });
    running.set(id, { action, accountId: target.accountId, work });
    return work;
  }

  return {
    list: (here: string) => records.filter(item => item.link.here === here).map(item => structuredClone(item.link)),
    check: (target: Target, signal?: AbortSignal) => move("check", target, { signal }),
    firstSend: (target: Target, options?: SendOptions) => move("first", target, options),
    send: (target: Target, options?: SendOptions) => move("send", target, options),
    splitOff: (target: Target) => move("split", target),
  };
}
