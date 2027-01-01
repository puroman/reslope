/** `reslope data update`, `delete`, `batch`, `acquire` and `profiles`, and `reslope connectors show`. */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { type Command, InvalidArgumentError, Option } from "commander";
import { adminTools, count, when } from "./admin-shared.js";
import { quote, range, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { ConnectorKey, ReslopeClient } from "./client.js";
import { DATA_BATCH_MAX_BYTES, DATA_BATCH_MAX_WRITES, dataBatchWrites, type DataDocument, type DataMutation, type DataWriteRequest, MAX_DOCUMENT_BYTES, RESERVATION } from "./data-contract.js";
import { dataObject, parseJson } from "./data-import.js";
import { jsonText, oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, NO_DATA_WRITE, input, usage } from "./outcome.js";
import { distinct } from "./sign-ins.js";

type Flags = { versionId?: string; operationKey?: string };
type Guarded = Flags & { file?: string; ifVersion?: number };
type Asked = Flags & { dryRun?: true; yes?: true };

/** The JSON object of a command: typed, from standard input or from a file. Without a sign-in, neither is read. */
export async function documentArgument({ io, client }: Session, json?: string, file?: string) {
  if ((json === undefined) === (file === undefined)) usage("Supply a JSON object, - for stdin, or --file");
  client();
  const raw = file !== undefined ? await readFile(file, "utf8") : json === "-" ? await io.stdin() : json!;
  return input(() => dataObject(parseJson(raw, t("Document")), t("Document")));
}
/** As DocumentEngine in src/lib/data/engine.ts, which takes the nearest limit without a word. */
function parseDuration(value: string) {
  const [, amount, unit] = /^(\d{1,6})(s|m)$/.exec(value) ?? [], ms = Number(amount) * (unit === "m" ? 60_000 : 1000);
  if (ms >= RESERVATION.min && ms <= RESERVATION.max) return ms;
  throw new InvalidArgumentError(t("give a time from 1s to 10m, for example 30s or 5m"));
}
function parseKey(value: string) {
  if (/^[!-~]{1,256}$/.test(value)) return value;
  throw new InvalidArgumentError(t("expected 1 to 256 printable ASCII characters without spaces"));
}
const collectionOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** What a person has to see of a document before it goes. */
function summary({ path, version, data }: DataDocument) {
  const line = jsonText(data);
  return { path, version, firstLine: line.length > 200 ? line.slice(0, 200) + "…" : line };
}
type Summary = ReturnType<typeof summary>;
const text = ({ path, version, firstLine }: Summary) => t("{path} (version {version}): {firstLine}", { path, version, firstLine });

/** Checks a batch as the server would, but names the entry that is wrong. */
function parseBatch(raw: string) {
  const file = input(() => parseJson(raw, t("The batch"))), parsed = dataBatchWrites.safeParse(file);
  const name = (index: number) => { const path = (file as { path?: unknown }[])[index]?.path; return t("Entry {n}", { n: index + 1 }) + (typeof path === "string" ? ` (${oneLine(path)})` : ""); };
  if (!parsed.success) {
    if (!Array.isArray(file) || !file.length || file.length > DATA_BATCH_MAX_WRITES) usage(t("The batch must be a JSON array of 1 to {max} writes", { max: DATA_BATCH_MAX_WRITES }));
    usage(parsed.error.issues.map(({ path: [index, ...field], message }) => `${name(Number(index))}: ${[...field, message].join(": ")}`).join("\n"));
  }
  const writes = parsed.data;
  writes.forEach((write, index) => {
    if (write.action === "set" || write.action === "update") {
      const data = input(() => dataObject(write.data, name(index)));
      if (Buffer.byteLength(JSON.stringify(data)) > MAX_DOCUMENT_BYTES) usage(t("{entry} exceeds the 256 KiB document body limit.", { entry: name(index) }));
    }
    if ((write.action === "update" || write.action === "str_replace") && write.if_version === undefined)
      usage(t("{entry} changes a document that exists, so it needs if_version: the version from data get", { entry: name(index) }));
    if (write.action === "delete" && writes.some((other, at) => at !== index && other.path === write.path))
      usage(t("{entry} deletes a document that is in the batch more than once", { entry: name(index) }));
  });
  return writes;
}

const HIDDEN = t("(not shown)"), secret = /key$|token|secret|passw|^auth(orization)?$|^x[-_]auth|^sig$|credential|signature|cookie/i;
/** The owner stores the key apart, but an author can write one into the declaration by mistake. */
function hide(value: unknown, name = ""): unknown {
  if (Array.isArray(value)) return value.map(row => hide(row, name));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, row]) => [key, hide(row, secret.test(name) ? name : key)]));
  return value !== null && typeof value !== "boolean" && secret.test(name) ? HIDDEN : value;
}
type Declaration = { type?: string; every?: string; run?: string; auth?: { header: string; prefix?: string }; requests?: Record<string, Record<string, unknown>> };
/** Everything the owner approves. The server's answer also has the last characters of the key and who stored it, so nothing is passed on unnamed. */
export function connectorView({ name, state, host, addedAt, declaration = {}, stoppedReason = null, lastRunAt = null, lastResult = null, nextRunAt = null }: ConnectorKey) {
  const { auth, requests = {}, ...rest } = declaration as Declaration, prefix = auth?.prefix;
  return { name, state, host, keyStored: addedAt !== null, stoppedReason, lastRunAt, lastResult, nextRunAt, declaration: { ...rest,
    ...auth && { auth: { header: auth.header, ...prefix !== undefined && { prefix: /^(?:(?:bearer|basic|token|apikey|key)[ :=]*)?$/i.test(prefix) ? prefix : HIDDEN } } },
    requests: Object.fromEntries(Object.entries(requests).map(([id, request]) => [id, Object.fromEntries(Object.entries(request).map(([field, value]) => [field, ["query", "body", "variables"].includes(field) ? hide(value) : value]))])) } };
}
const states: Record<string, string> = { needs_key: "waits for its owner to connect it", needs_approval: "waits for its owner to approve the change", live: "approved and running", stopped: "stopped" };
export function connectorLines({ name, state, host, stoppedReason, declaration: { type, every, run = "admin", auth, requests, ...rest } }: ReturnType<typeof connectorView>) {
  const plain = (value: unknown) => typeof value === "string" ? value : jsonText(value);
  return [`${name}: ${t(Object.hasOwn(states, state) ? states[state] : state)}${stoppedReason ? ` (${stoppedReason})` : ""}`,
    ...[t("Sends requests to: https://{host} ({type})", { host, type: type ?? "-" }),
      ...auth ? [t("Sends the key in the header: {header}", { header: auth.header }) + (auth.prefix ? " " + t("after \"{prefix}\"", { prefix: auth.prefix }) : "")]
        : [type === "http" ? t("Sends the key in the header: Authorization, after \"Bearer \"") : t("Sends the key in the usual header of {type}", { type: type ?? "-" })],
      t("Runs by itself every: {every}", { every: every ?? "-" }),
      t("Who can start it: its owner and editors, and on the page signed-in people whose access to the data is at least {run}", { run }),
      ...Object.entries(rest).filter(([key]) => key !== "host").map(([key, value]) => `${key}: ${plain(value)}`),
      ...Object.entries(requests).flatMap(([id, { get, post, ...request }]) => [t("Request {id}:", { id }) + (get ?? post ? ` ${get ? "GET" : "POST"} https://${host}${get ?? post}` : ""),
        ...Object.entries(request).map(([key, value]) => `  ${key === "into" ? t("writes into") : key}: ${plain(value)}`)])].map(line => "  " + line)];
}

export function dataWriting(session: Session) {
  const { program, client, emit, io, next, source, shareNotice, confirmation } = session, { say, save } = adminTools(session);
  const group = (name: string) => program.commands.find(command => command.name() === name)!, data = group("data");
  /** Whoever came through a link needs its token again for the command in `next`. */
  const noted = (message: string) => [message, shareNotice()].filter(Boolean).join("\n");
  /** A command that only reads, and shows what is there now. */
  function reading(slug: string, paths: string[], { versionId }: Flags) {
    const at = versionId === undefined ? "" : " --version-id=" + quote(versionId), collections = new Set(paths.map(collectionOf)), [collection] = collections;
    return paths.length === 1 ? next("data get" + at, slug, paths[0]) : next("data ls" + at, slug, ...collections.size === 1 && collection ? [collection] : []);
  }
  /** What is at these paths now. All of them have to be there. */
  async function present(c: ReslopeClient, slug: string, paths: string[], versionId?: string) {
    const found = await Promise.all(paths.map(path => c.dataRead(slug, { action: "get", path }, versionId))), gone = paths.filter((_, index) => !found[index].document);
    if (gone.length) throw new CliError(t("Nothing was sent. There is no document at {paths}, or you may not read it. If you repeat a command whose answer was lost, look first: it may have done its work.", { paths: gone.join(", ") }), EXIT.failed, { code: "not_found", denied: true });
    return found.map(row => row.document!);
  }
  /** Sends a write once: the client repeats it with the same key, and the server knows that key for 24 hours. `repeat` says how a person can. */
  async function send(c: ReslopeClient, slug: string, request: DataWriteRequest, flags: Flags, nothing: string, repeat?: (operationKey: string) => string) {
    const operationKey = flags.operationKey ?? randomUUID(), writes = request.action === "batch" ? request.writes : [request], single = writes.length === 1 ? writes[0] : undefined;
    const look = reading(slug, [...new Set(writes.map(row => row.path))], flags);
    const doubt = () => noted([t("The server did not confirm the change, so it may have been saved. Look before you repeat it: {command}", { command: look }),
      ...repeat ? [repeat(operationKey)] : []].join("\n"));
    return save(() => c.dataWrite(slug, request, { ...flags, operationKey }), { need: ["generation"], next: look, doubt }).catch(error => {
      if (error instanceof CliError) throw error;
      const { status, body, currentDataVersion: version } = answer(error)!, reason = (body as { error?: unknown } | null)?.error;
      const changed = (message: string) => new CliError(noted(nothing + " " + message), EXIT.changed, { cause: error, code: "conflict", next: look });
      if (status === 409) throw changed(!single ? t("One of the documents has another version than the command was for, so somebody changed it meanwhile.")
        : version === undefined ? t("{path} is not there any more, or you may not read it.", { path: single.path })
          : t("{path} changed meanwhile: the command was for version {before}, and now it has version {version}.", { path: single.path, before: single.if_version ?? "-", version }));
      if (reason === "if_version is required for existing documents.") throw changed(single ? t("There is a document at {path} already.", { path: single.path }) : t("There is a document already where an entry without if_version creates one."));
      // It checks this once more after saving, so a refusal does not prove that nothing happened.
      if (reason === NO_DATA_WRITE) throw new CliError(noted(t("The server does not let you write there. The rules of the artifact may not allow it, an administrator may have taken the artifact down, or this sign-in may only read. An operator token cannot write shared data at all.")),
        EXIT.failed, { cause: error, code: "forbidden", denied: true, next: look });
      throw error;
    });
  }
  /** The version that a write is for. Without one from the person, the command reads it, and says so. */
  async function guard(c: ReslopeClient, slug: string, path: string, { ifVersion, versionId }: Guarded, need?: true) {
    if (ifVersion !== undefined) return { version: ifVersion, read: false };
    const version = need ? (await present(c, slug, [path], versionId))[0].version : (await c.dataRead(slug, { action: "get", path }, versionId)).document?.version;
    return { version, read: version !== undefined };
  }
  type Guard = Awaited<ReturnType<typeof guard>>;
  const again = (base?: Guard) => (operationKey: string) => t("Within 24 hours, the same command with {flags} never saves it a second time.",
    { flags: [...base?.read ? ["--if-version=" + base.version] : [], "--operation-key=" + quote(operationKey)].join(" ") });
  const told = ({ version, read }: Guard) => read ? " " + t("The command read version {version} just before, and changed only that one.", { version: version! }) : "";
  const now = (version?: number) => version === undefined ? "" : t(" (version {version})", { version });

  const writing = (name: string, description: string) => data.command(name).description(t(description)).argument("<slug>");
  const versioned = (command: Command) => command.option("--version-id <id>", t("use this served content version; current rules still apply"));
  const common = (command: Command) => versioned(command).option("--operation-key <key>", t("a key of your own: within 24 hours, the same command with the same key never writes twice"), parseKey);
  const guarded = (command: Command) => command.option("-f, --file <file>", t("read the JSON object from a file"))
    .option("--if-version <n>", t("the version it is for (default: the one that is there, which the command reads first)"), range(Number.MAX_SAFE_INTEGER, "expected a positive integer"));
  const asking = (command: Command) => common(command.option("--dry-run", t("show what would happen, and send nothing")).option("--yes", t("do it without asking")));
  const asks = t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json."), meanwhile = t("If somebody changed a document meanwhile, nothing is saved (exit code 4).");
  const back = t("The way back is an earlier state of all data: see data snapshots and data restore. Whoever may manage the data and write every document that this changes can do it, such as the owner and editors. That also takes back every later change by anybody, and the server keeps only some states.");
  const unchecked = t("Nothing was sent, and only the server knows whether you may do it.");

  common(guarded(writing("update", "Change some fields of a document, or replace a text in one field").argument("<path>").argument("[json]", t("JSON object with the fields to change, or - to read stdin"))))
    .option("--field <field>", t("the top-level field to replace a text in")).option("--old <text>", t("the text to replace; it has to be there exactly once")).option("--new <text>", t("what to put in its place"))
    .addHelpText("after", [t("Fields that you do not name stay. Objects inside are merged too, a list is replaced as a whole, and {\"field\":{\"__delete__\":true}} removes a field."), meanwhile].join(" "))
    .action(async (slug: string, path: string, json: string | undefined, { field, old, new: replacement, ...flags }: Guarded & { field?: string; old?: string; new?: string }) => {
      const words = [field, old, replacement], replacing = words.some(word => word !== undefined);
      if (replacing && (words.includes(undefined) || !old || json !== undefined || flags.file !== undefined)) usage("To replace a text, give --field, --old and --new, and no JSON. --old cannot be empty");
      const change = replacing ? { action: "str_replace" as const, data: { field: field!, old: old!, new: replacement! } } : { action: "update" as const, data: await documentArgument(session, json, flags.file) };
      const c = client(), base = await guard(c, slug, path, flags, true);
      const result = await send(c, slug, { ...change, path, if_version: base.version }, flags, t("Nothing was saved."), again(base));
      emit({ ...result, if_version: base.version, if_version_read: base.read }, () => say([t("Saved {path}{version}, generation {generation}.", { path, version: now(result.writes[0].version), generation: result.generation }) + told(base)]));
    });

  asking(writing("delete", "Delete documents: all of them, or none").argument("<path...>", t("document paths")))
    .addHelpText("after", [t("It shows path, version and the beginning of each document first, and deletes only that version."), asks, meanwhile, back].join(" "))
    .action(async (slug: string, given: string[], { dryRun, yes, ...flags }: Asked) => {
      const paths = distinct(given, t("A document path"));
      if (paths.length > DATA_BATCH_MAX_WRITES) usage(t("{n} documents are too many for one call. The server takes at most {max}", { n: paths.length, max: DATA_BATCH_MAX_WRITES }));
      const confirm = confirmation(yes ?? dryRun), c = client(), documents = (await present(c, slug, paths, flags.versionId)).map(summary), effects = [t("They go for everybody, in every version of the artifact."), back];
      const report = (head: string, generation?: number) => emit({ slug, documents, changed: true, effects, dryRun, generation }, () => say([head, ...[...documents.map(text), ...effects].map(line => "  " + line)]));
      if (dryRun) return report(unchecked + " " + t("This would be deleted:"));
      await confirm([count(paths.length, "Delete {n} document?", "Delete {n} documents?"), ...documents.map(text), ...effects]);
      const writes = documents.map(({ path, version }) => ({ action: "delete" as const, path, if_version: version }));
      report(t("Deleted:"), (await send(c, slug, { action: "batch", writes }, flags, t("Nothing was deleted."))).generation);
    });

  asking(writing("batch", "Write several changes as one: all of them, or none").argument("<file>", t("JSON file, or - to read stdin")))
    .addHelpText("after", [t("The file is a JSON array of 1 to 50 writes, at most 1 MiB: {\"action\", \"path\", \"data\", \"if_version\"}. The action is set, update, str_replace (its data is {\"field\", \"old\", \"new\"}) or delete. Every entry about a document that exists needs if_version, the version from data get; without it, set only creates. A delete may leave it out: then the command reads the version and shows it."),
      t("If the batch deletes something, it shows those documents first."), asks, meanwhile, back].join(" "))
    .action(async (slug: string, file: string, { dryRun, yes, ...flags }: Asked) => {
      const c = client(), writes = parseBatch(await source(file)), going = writes.filter(row => row.action === "delete"), saved = new Set(writes.filter(row => row.action !== "delete").map(row => row.path)).size;
      const confirm = going.length ? confirmation(yes ?? dryRun) : undefined, deleted = (await present(c, slug, going.map(row => row.path), flags.versionId)).map(summary);
      const versions = new Map(deleted.map(row => [row.path, row.version])), stale = going.find(row => row.if_version !== undefined && row.if_version !== versions.get(row.path));
      if (stale) throw new CliError(noted(t("Nothing was sent. {path} has version {version} now, and the batch wants to delete version {before}.", { path: stale.path, version: versions.get(stale.path)!, before: stale.if_version! })), EXIT.changed, { next: reading(slug, [stale.path], flags) });
      const complete = writes.map((row): DataMutation => row.action === "delete" ? { ...row, if_version: versions.get(row.path) } : row);
      if (Buffer.byteLength(JSON.stringify({ action: "batch", writes: complete })) > DATA_BATCH_MAX_BYTES) usage("The batch exceeds the 1 MiB limit");
      const effects = going.length ? [t("What is deleted goes for everybody, in every version of the artifact."), back] : [], numbers = { saved, deleted: deleted.length };
      const report = (head: string, result = {}) => emit({ slug, ...result, saved, deleted, changed: true, effects, dryRun }, () => say([head, ...[...deleted.map(row => t("Deletes {row}", { row: text(row) })), ...effects].map(line => "  " + line)]));
      if (dryRun) return report(unchecked + " " + t("Documents it would write: {saved}. Documents it would delete: {deleted}.", numbers));
      await confirm?.([t("Documents to write: {saved}. Documents to delete: {deleted}. All of it happens, or nothing. Go on?", numbers), ...deleted.map(row => t("Deletes {row}", { row: text(row) })), ...effects]);
      const result = await send(c, slug, { action: "batch", writes: complete }, flags, t("Nothing was saved or deleted."), going.length ? undefined : again());
      report(t("Done in one step, generation {generation}. Documents written: {saved}. Documents deleted: {deleted}.", { ...numbers, generation: result.generation }), result);
    });

  const meaning = t("While it lasts, nobody else can reserve the document, but anybody who may write can still change or delete it, so everybody who works on it has to reserve it first.");
  versioned(guarded(writing("acquire", "Reserve a document for a time, so that others who ask for it are refused").argument("<path>").argument("[json]", t("JSON object with fields to change at the same time, or - to read stdin"))))
    .addOption(new Option("--for <duration>", t("how long, from 1s to 10m")).argParser(parseDuration).default(RESERVATION.usual, "30s")).addHelpText("after", [meaning,
      t("It is for your account, so your other programs are not refused. Reserving it again starts the time anew, and --for 1s lets it end after a second. It saves the document as a new version, and creates it if it is not there. If somebody else has it, the exit code is 4.")].join(" "))
    .action(async (slug: string, path: string, json: string | undefined, { for: ttl_ms, ...flags }: Guarded & { for: number }) => {
      const change = json === undefined && flags.file === undefined ? undefined : await documentArgument(session, json, flags.file), c = client(), base = await guard(c, slug, path, flags);
      const result = await send(c, slug, { action: "acquire", path, data: change, if_version: base.version, ttl_ms }, flags, t("Nothing was reserved."), () => t("After that you can reserve it again, without --if-version and without the JSON, which may be saved already: your own account is not refused."));
      if (!result.acquired) throw new CliError(noted(t("Nothing was reserved or changed. Somebody else has reserved {path}. The server does not say who or until when; it lasts 10 minutes at most, unless they reserve it again.", { path })), EXIT.changed, { code: "reserved", next: reading(slug, [path], flags) });
      emit({ ...result, ttl_ms, if_version: base.version, if_version_read: base.read }, () => say([t("Reserved {path} for {seconds} seconds{version}, generation {generation}.", { path, seconds: ttl_ms / 1000, version: now(result.writes[0].version), generation: result.generation }) + told(base), meaning]));
    });

  reads(writing("profiles", "Show the people behind the data")).argument("[id...]", t("IDs from the data, such as updated_by (default: everybody who last changed a document you can read)"))
    .option("--version-id <id>", t("use this served content version; current rules still apply"))
    .addHelpText("after", t("The server gives names only to signed-in members of the workspace, only of people who can open the artifact, and only if the artifact declares the profile of its users."))
    .action(async (slug: string, given: string[], { versionId }: Flags) => {
      const c = client(false), ask = async (ids: string[]) => (await c.dataRead(slug, { action: "profiles", ids }, versionId)).profiles;
      let ids = distinct(given, t("An ID")), withheld = false;
      // Whether the server gives names at all, before everything is read.
      if (!ids.length && !(withheld = await ask([]) === null)) {
        const found = new Set<string>();
        for (const { path } of (await c.dataDescribe(slug, { versionId })).collections) for (let cursor: string | null | undefined; cursor !== null;) {
          const page = await c.dataRead(slug, { action: "list", path, limit: 1000, cursor }, versionId);
          for (const { updated_by } of page.documents) if (updated_by) found.add(updated_by);
          cursor = page.cursor;
        }
        ids = [...found];
      }
      const profiles: ({ id: string; name: string | null; email?: string; avatarUrl?: string })[] = [];
      for (let start = 0; start < ids.length && !withheld; start += 100) {
        const part = ids.slice(start, start + 100), rows = await ask(part);
        if (!(withheld = rows === null)) profiles.push(...part.map((id, index) => ({ ...rows![index], id, name: rows![index]?.name || null })));
      }
      emit({ slug, profiles: withheld ? null : profiles }, () => say(withheld ? [t("The server does not give names here. The artifact may not declare the profile of its users, or you are not signed in as a member of its workspace.")]
        : profiles.length ? profiles.map(({ id, name, email }) => `${id}  ${name ?? t("(no name: unknown, or cannot open the artifact)")}${email ? ` (${email})` : ""}`) : [t("Nobody: no document that you can read says who changed it.")]));
    });

  reads(group("connectors").command("show")).description(t("Show everything a Live connector declares, before its owner approves it")).argument("<slug>").argument("[name]", t("connector name from connectors status (default: all)"))
    .addHelpText("after", t("Only the owner and editors can read it. It never shows the stored key. A value in the declaration whose name looks like a secret is hidden too, but a secret that the author wrote elsewhere in it would show. Only the owner can approve it, in the browser or with connectors approve, set-key or connect."))
    .action(async (slug: string, name?: string) => {
      const c = client(), { connectors } = await c.connectors(slug), rows = connectors.filter(row => name === undefined || row.name === name).map(connectorView);
      if (name !== undefined && !rows.length) throw new CliError(t("{slug} has no connector named {name}. It has: {names}", { slug, name, names: connectors.map(row => oneLine(row.name)).join(", ") || "-" }), EXIT.failed, { code: "not_found" });
      const approval = rows.some(row => row.state !== "live") ? c.absolute(`/s/${encodeURIComponent(slug)}?panel=live`) : null;
      emit({ slug, connectors: rows, approval }, () => say(rows.length ? [...rows.flatMap(connectorLines), ...approval ? [t("Only the owner can approve or connect it, in the browser: {approval} or with reslope connectors approve, set-key or connect", { approval })] : []] : [t("No Live connectors declared.")]));
    });
}
