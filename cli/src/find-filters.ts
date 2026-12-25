/** `reslope find` with the filters of the website's library, and a shared folder or library by its link. */
import { Option, type Command } from "commander";
import { adminTools, checkCursor, count, flag } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { FeedRow, ReslopeClient } from "./client.js";
import { matches } from "./connections/server.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";
import type { ArtifactStatus } from "./artifact-status.js";

/** Our word for each kind, and the server's. "folder" would read like --folder. */
const KINDS = { document: "document", page: "single", files: "folder" } as const;
/** From packages/contracts/src/catalog/pages.ts and src/lib/directory-query.ts. The server cuts off what is longer, and does not say so. */
const PAGE = 48, WORDS = 200, TAGS = 10, TAG = 48;
/** The server drops a tag that has no letter or digit on each side of its colon. */
const validTag = (tag: string) => tag.length <= TAG && /^[^:]*[\p{L}\p{N}_][^:]*(:.*[\p{L}\p{N}_].*)?$/u.test(tag);

export interface Filters {
  folder?: string; unfiled?: true; pinned?: true; shared?: true; private?: true; sharedWithMe?: true; kind?: keyof typeof KINDS;
  drafts?: true; retired?: true; current?: true; sort?: "updated" | "title"; collection?: string;
}
type Flags = Filters & { includeDrafts?: boolean; public?: boolean; tag?: string[]; limit?: number; cursor?: string; passages?: number; maxChars?: number };

export const filterOptions = (command: Command) => command
  .option("--folder <id>", t("what is in this folder of mine (ID from folders list), also what others own"))
  .option("--unfiled", t("mine that are in no folder"))
  .option("--pinned", t("what I pinned"))
  .addOption(new Option("--kind <kind>", t("document: PDF, Word or PowerPoint; page: one HTML page (listed as single); files: a page with its files (listed as folder)")).choices(Object.keys(KINDS)))
  .option("--shared", t("mine that others can open"))
  .option("--private", t("mine that only I can open"))
  .option("--shared-with-me", t("what others share with me"))
  .option("--drafts", t("include drafts of other people; yours are always there"))
  .option("--retired", t("include what other people retired or replaced; yours is always there"))
  .option("--current", t("with words or a tag: leave out drafts and what is retired or replaced"))
  .addOption(new Option("--sort <order>", t("updated: newest change first; title: by title")).choices(["updated", "title"]))
  .option("--collection <link>", t("open a shared folder or library by its link, also without signing in"));

const lists = { public: "--public", pinned: "--pinned", sharedWithMe: "--shared-with-me", shared: "--shared", private: "--private" } as const;

/** Refuses what the server would ignore without a word. */
function plan(words: string[], flags: Flags) {
  const { folder, unfiled, tag: tags = [], kind, sort, drafts, includeDrafts, retired } = flags, q = words.join(" ").trim();
  const chosen = (Object.keys(lists) as (keyof typeof lists)[]).filter(name => flags[name]), [list] = chosen;
  if (chosen.length > 1) usage(t("Choose one of {flags}", { flags: chosen.map(name => lists[name]).join(", ") }));
  if (folder !== undefined && unfiled) usage("Choose one of --folder, --unfiled");
  if (folder !== undefined && !folder.trim()) usage("--folder needs a folder ID");
  if (words.length && !q) usage("The words to search for are empty");
  if (q.length > WORDS) usage(t("At most {max} characters to search for", { max: WORDS }));
  if (tags.length > TAGS) usage(t("At most {max} tags", { max: TAGS }));
  const wrong = tags.find(tag => !validTag(tag));
  if (wrong !== undefined) usage(t("This is not a tag: \"{tag}\"", { tag: wrong }));
  if (flags.passages !== undefined || flags.maxChars !== undefined) usage("--passages and --max-chars are for a search in the contents. With these filters, words are looked for in the title only.");
  if (list === "public" && (folder !== undefined || unfiled || q || tags.length)) usage("--public takes no folder, words or tags");
  const scope = list === "public" ? "public" : list === "pinned" ? "pinned" : list === "sharedWithMe" ? "collab" : list || folder === undefined ? "owned" : "feed";
  if ((drafts || includeDrafts || retired) && (scope === "owned" || scope === "pinned"))
    usage("This list always has drafts and retired artifacts, marked as such. --drafts and --retired are for --shared-with-me, --folder and --public.");
  if (retired && (q || tags.length)) usage("With words or a tag, retired artifacts are always in the list, so --retired would change nothing.");
  const params = new URLSearchParams({ scope, pageSize: String(PAGE) });
  const add = (name: string, value?: string | false) => { if (value) params.append(name, value); };
  add("q", q);
  add("folder", unfiled ? "unfiled" : folder);
  add("kind", kind && KINDS[kind]);
  add("sharing", (list === "shared" || list === "private") && list);
  add("sort", sort);
  add("include_drafts", (drafts || includeDrafts) && "1");
  add("include_retired", retired && "1");
  for (const tag of tags) add("tag", tag);
  const repeat = [...chosen.map(name => lists[name]), ...unfiled ? ["--unfiled"] : [], ...flag("folder", folder), ...flag("kind", kind), ...flag("sort", sort),
    ...drafts || includeDrafts ? ["--drafts"] : [], ...retired ? ["--retired"] : [], ...tags.flatMap(tag => flag("tag", tag))];
  return { scope, params, repeat } as const;
}

const titles = { owned: "My artifacts", feed: "In this folder", pinned: "My pins", collab: "Shared with me", public: "Public catalog, not necessarily mine" };
const names = { owned: "mine", feed: "folder", pinned: "pinned", collab: "shared-with-me", public: "public" };

export function filteredFind(session: Session, statusLabel: (status?: ArtifactStatus) => string) {
  const { io, client, base, emit, json, next } = session, { say } = adminTools(session);
  const noFolder = (id: string, command?: string) => new CliError(t("There is no folder with the ID {id} here.", { id }), EXIT.failed, { code: "not_found", next: command ?? null });

  /** Behind the last page the server sends the last one again, and an unknown folder gives everything. Its answer names what it did. */
  async function read(c: ReslopeClient, params: URLSearchParams, start: number, limit: number) {
    const rows = new Map<string, FeedRow & { folder: { id: string; name: string } | null }>(), folder = params.get("folder");
    for (let page = Math.floor(start / PAGE), end = start; ; page++) {
      params.set("page", String(page));
      const { sites, total, query, folders: { folders, assign } } = await c.feed(params), first = page * PAGE;
      if (folder && query.folder !== folder) throw noFolder(folder, next("folders list"));
      const taken = query.page === page ? sites.slice(end - first, start + limit - first) : [];
      for (const row of taken) {
        const place = folders.find(({ id }) => id === assign[row.slug]);
        rows.set(row.slug, { ...row, thumbnailVersion: undefined, folder: place ? { id: place.id, name: place.name } : null });
      }
      end += taken.length;
      if (!taken.length || end >= total || end >= start + limit) return { rows: [...rows.values()], total, end: taken.length && end < total ? end : null };
    }
  }

  async function browse(words: string[], flags: Flags) {
    const { scope, params, repeat } = plan(words, flags), { limit = 50, folder } = flags, start = flags.cursor === undefined ? 0 : cursorOf(flags.cursor);
    const c = client();
    if (folder !== undefined && !(await c.listFolders()).folders.some(row => row.id === folder)) throw noFolder(folder, next("folders list"));
    const { rows, total, end } = await read(c, params, start, limit);
    const more = end === null ? undefined : next(["find", ...repeat, "--limit=" + limit, "--cursor=" + end, ...json() ? ["--json"] : []].join(" "), ...words);
    emit({ scope: names[scope], artifacts: rows, total, hasMore: !!more, nextCursor: end === null ? null : String(end), next: more ?? null }, () => {
      say([rows.length ? t("{list}: {n} of {total}", { list: t(titles[scope]), n: rows.length, total }) : total ? t("Nothing more: the list has {total}.", { total }) : t("No artifact fits these filters.")]);
      for (const row of rows) {
        const by = row.authorName ?? t("somebody else"), whose = row.relationship === "owned" ? "" : t(row.relationship === "shared" ? "shared by {name}" : "public, by {name}", { name: by });
        const notes = [row.title, statusLabel(row.status), whose, row.folder && t("in {folder}", { folder: row.folder.name }), row.pinned && t("pinned")];
        say([`  ${row.slug.padEnd(14)} ${row.kind.padEnd(9)} ${(row.access ?? row.visibility ?? "").padEnd(9)} ${notes.filter(Boolean).join(" · ")}`]);
      }
    });
    if (more) io.err(more);
  }

  /** The token of a link to this server, or of a token alone. Messages never repeat it: whoever has it may open what is shared. */
  function tokenOf(link: string) {
    const url = URL.parse(link), here = base();
    if (url && !matches(here, url.href)) usage("This link is of another server than this call, so nothing was sent. Name its server with --base or --account.");
    const token = url ? /^\/c\/([\w-]+)\/?$/.exec(url.pathname.slice(new URL(here).pathname.replace(/\/$/, "").length))?.[1] : /^[\w-]+$/.exec(link)?.[0];
    return token ?? usage("This is not the link of a shared folder or library. It ends with /c/ and a token.");
  }

  async function open(link: string, words: string[], { folder, unfiled, collection: _, ...others }: Flags) {
    const extra = Object.keys(others).map(name => "--" + name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase())), q = words.join(" ").trim().toLowerCase();
    if (extra.length) usage(t("--collection takes only words, --folder and --unfiled, and shows everything at once; not {flags}", { flags: extra.join(", ") }));
    if (folder !== undefined && unfiled) usage("Choose one of --folder, --unfiled");
    if (words.length && !q) usage("The words to search for are empty");
    const token = tokenOf(link), { state, items, name = null, owner = null, folders = [] } = await client(false).collection(token);
    if (state === "unavailable") throw new CliError("This link opens nothing: the sharing was stopped, or the link is not complete. Ask the person who shared it for a new one.", EXIT.failed, { code: "collection_unavailable", next: null });
    if (state === "login") throw new CliError("Nothing in this shared folder is open to a visitor. Sign in to see what is open to you.", EXIT.signIn, { denied: true });
    if (state === "ready" && folder !== undefined && !folders.some(row => row.id === folder)) throw noFolder(folder);
    const artifacts = items.filter(row => (folder === undefined || row.folderId === folder) && (!unfiled || !row.folderId) && row.title.toLowerCase().includes(q))
      .map(({ slug, title, tenantName, updatedAt, comments, folderId }) => ({ slug, title, workspace: tenantName, updatedAt, comments, folder: folders.find(row => row.id === folderId)?.name ?? null }));
    emit({ scope: "collection", state, name, owner, folders, artifacts, total: artifacts.length }, () => {
      if (state === "empty") return say([t("You are signed in, but nothing in this shared folder is open to you.")]);
      say([t("{name}, shared by {owner}: {n}", { name: name ?? "", owner: owner ?? t("somebody else"), n: count(artifacts.length, "{n} artifact", "{n} artifacts") }), ...folders.map(row => t("folder {id}  {name}  ({n})", { id: row.id, name: row.name, n: row.count })),
        ...artifacts.map(row => `  ${row.slug.padEnd(14)} ${[row.title, row.workspace, row.folder && t("in {folder}", { folder: row.folder }), row.comments && t("can comment")].filter(Boolean).join(" · ")}`)]);
    });
  }

  /** False if this is a search or list without these filters. */
  return async (words: string[], flags: Flags) => {
    const { collection, folder, unfiled, pinned, kind, shared, sharedWithMe, retired, sort, drafts, current, includeDrafts } = flags, searching = !!(words.length || flags.tag);
    if (collection !== undefined) await open(collection, words, flags);
    else {
      const filtered = [folder, unfiled, pinned, kind, shared, flags.private, sharedWithMe, retired, sort, searching ? undefined : drafts].some(value => value !== undefined);
      if (current && (filtered || !searching)) usage("--current works only for words or a tag without other filters: the server always lists your own drafts and retired artifacts.");
      if (current && (drafts || includeDrafts)) usage("Choose one of --current, --drafts");
      if (!filtered) return false;
      await browse(words, flags);
    }
    return true;
  };
}
function cursorOf(value: string) {
  try { return checkCursor(value); } catch { return usage("This cursor is not from a list with these filters. Repeat the command without --cursor."); }
}
