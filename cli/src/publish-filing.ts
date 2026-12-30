/** `reslope publish --tag --card --folder`: what is saved on a new artifact right after its content. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { Command } from "commander";
import { quote } from "./arguments.js";
import type { Session } from "./cli.js";
import type { ReslopeClient, SitePreview } from "./client.js";
import { readTags } from "./find-filters.js";
import { oneLine, t } from "./i18n.js";
import { folderText, tools } from "./library.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { publicationId } from "./recovery.js";
import { MAX_TAGS_PER_SITE } from "./tag-format.js";

/** From src/lib/site-preview.ts. */
const PNG_BYTES = 2 * 1024 * 1024, HTML_BYTES = 256 * 1024, PNG = Buffer.from("89504e470d0a1a0a", "hex");

export interface FilingFlags { tag?: string[]; card?: string; cardPng?: string; cardHtml?: string; folder?: string }
export const filingOptions = (command: Command) => command
  .option("--tag <tag>", t("save this tag with it (repeatable, e.g. --tag project:cloud --tag type:report)"), (value: string, previous: string[] = []) => [...previous, value])
  .option("--card <json>", t("feed card or illustrated cover as JSON, as for reslope preview --card"))
  .option("--card-png <file>", t("feed card as a PNG picture, 1280x800, up to 2 MiB"))
  .option("--card-html <file>", t("feed card as static HTML, 1280x800, up to 256 KiB"))
  .option("--folder <id>", t("file it in this folder of mine (ID from folders list); a shared folder is refused"));

/** The card that `preview` and `publish` send. */
export async function cardOf({ card, png, html }: { card?: string; png?: string; html?: string }) {
  if (png !== undefined) return { png: await readFile(png, "base64") };
  if (html !== undefined) return { html: await readFile(html, "utf8") };
  let value;
  try { value = JSON.parse(card!); } catch { return usage("--card must be JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) usage("--card must be a JSON object");
  if ("template" in value && "image" in value) usage(t("Choose either a card template or an image"));
  return { card: value as Record<string, unknown> };
}

/** What the options ask for, checked as far as this machine can. Undefined without any of them. */
export async function readFiling(target: string, { tag, card, cardPng: png, cardHtml: html, folder }: FilingFlags) {
  // Without its comma, a list would become one long tag.
  const list = tag?.find(text => text.includes(","));
  if (list !== undefined) usage(t("Give each tag its own --tag, without commas: \"{list}\"", { list }));
  const tags = tag && readTags(tag, MAX_TAGS_PER_SITE), cards = [card, png, html].filter(value => value !== undefined).length;
  if (cards > 1) usage("Choose one of --card, --card-png, --card-html");
  if (folder !== undefined && !folder.trim()) usage("--folder needs a folder ID");
  if (!tags && !cards && folder === undefined) return;
  if (!cards) return { tags, folder };
  if (/\.(pdf|docx?|pptx?)$/i.test(target)) usage("A document keeps its cover, so it takes no card");
  const body = await cardOf({ card, png, html }).catch(error => { throw error instanceof CliError ? error : new CliError(t("Cannot read the card: {message}", { message: error.message }), EXIT.usage); });
  if ("png" in body) {
    const bytes = Buffer.from(body.png!, "base64");
    if (!bytes.subarray(0, PNG.length).equals(PNG)) usage("The file of --card-png is not a PNG picture");
    if (bytes.length > PNG_BYTES) usage("The file of --card-png is larger than 2 MiB");
  }
  if ("html" in body) {
    if (body.html!.includes("\0") || !/<[a-z!]/i.test(body.html!)) usage("The file of --card-html is not an HTML page");
    if (Buffer.byteLength(body.html!) > HTML_BYTES) usage("The file of --card-html is larger than 256 KiB");
  }
  const [source, flag] = png !== undefined ? ["png", "--png=" + quote(png)] : html !== undefined ? ["html", "--html=" + quote(html)] : ["card", "--card=" + quote(card!)];
  return { tags, folder, card: { body, source, flag } };
}

/** Whether this key has published something, also from another machine. When nobody can tell, it counts as yes. The names of the steps are those of transfer() in publish.ts. */
async function wasUsed(c: ReslopeClient, key: string) {
  const id = await publicationId(c, key);
  const known = (step: string) => c.operationStatus(id + ":" + step).then(({ status }) => status !== "retryable", error => answer(error)?.code !== "operation_not_found");
  if (await known("inline")) return true;
  for (let round = 0; round < 100; round++) {
    if (await known("commit:" + round)) return true;
    if (!await known("start:" + round)) return false;
  }
  return true;
}

type Step = { name: string; command: string; operands?: string[] } & (
  | { preview?: false; write(slug: string): Promise<object>; read(slug: string): Promise<object> }
  | { preview: true; apply(slug: string, versionId: string, now: SitePreview, again: boolean): Promise<object> }
);

/** Checks what only the server knows. Then it gives the function that saves all of it on the published artifact, each step whatever became of the others. */
export async function prepareFiling(session: Session, c: ReslopeClient, { tags, card, folder }: NonNullable<Awaited<ReturnType<typeof readFiling>>>, key?: string) {
  const { save, find } = tools(session), doubt = () => t("It may have been saved all the same."), steps: Step[] = [];
  const differs = (now: string): never => { throw new Error(t("now it is {now}", { now })); };
  if (tags) steps.push({ name: t("tags"), command: "tags", operands: tags, write: async slug => {
    const { tags: saved, newTags } = await save(() => c.setSiteTags(slug, tags), { need: ["tags"], doubt });
    return { tags: saved, newTags };
  }, read: async slug => {
    const { tags: now } = await c.siteTags(slug);
    return String([...now].sort()) === String([...tags].sort()) ? { tags: now } : differs(now.join(", ") || t("none"));
  } });
  if (card) {
    const requested = card.body.card;
    steps.push({ name: t("card"), preview: true, command: "preview " + card.flag, apply: async (slug, versionId, now, again) => {
      const { source, revision, card: current } = now;
      // A publication with visibility can install an automatic preview before filing.
      // On a replay only an untouched preview can be set without asking again.
      if ((source === "default" && revision === 0) || (!again && source === "auto")) {
        const guard = { expected_version: versionId, expected_preview_revision: revision };
        const saved = await save(() => c.setSitePreview(slug, card.body, guard), { need: ["source"], doubt });
        return { preview: { source: saved.source, revision: saved.revision } };
      }
      if (!again) return differs(source);
      if (source === "card" && requested) {
        // An identical illustration may have been saved for a newer publication.
        if (requested.template !== undefined && (!versionId || now.coverVersionId !== versionId)) return differs(t("a different card"));
        // Card reads omit the image bytes. Older servers only expose the text.
        const { image, ...fields } = requested;
        if (image !== undefined && typeof image !== "string") return differs(t("a different card"));
        if (now.cardImageSha256 !== undefined) {
          const digest = image ? createHash("sha256").update(image, "base64").digest("hex") : null;
          if (digest !== now.cardImageSha256) return differs(t("a different card"));
        }
        // The server trims user text. Compare the saved facts in order, independent of JSON key order.
        const trim = (field: unknown) => typeof field === "string" ? field.trim() : field;
        const asked = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? v.map(trim) : trim(v)]));
        if (!isDeepStrictEqual(current, asked)) return differs(t("a different card"));
      }
      return source === card.source ? { preview: { source, revision } } : differs(source);
    } });
  }
  if (folder !== undefined) {
    const place = folderText(find((await c.listFolders()).folders, folder)), command = "set --folder=" + quote(folder);
    const shared = await c.sharingSummary().then(({ sharedFolders }) => sharedFolders.includes(folder)).catch(() => undefined);
    if (shared !== false) throw new CliError(t(shared ? "The folder {place} is shared, so filing there changes who can open the artifact. Nothing was sent. First run reslope publish without --folder, then {command} SLUG, which shows the change and asks."
      : "The server did not say whether the folder {place} is shared, and filing in a shared folder changes who can open the artifact. Nothing was sent. First run reslope publish without --folder, then {command} SLUG.",
      { place, command: session.next(command) }), EXIT.usage, { code: "sharing_would_change" });
    steps.push({ name: t("folder"), command, write: async slug => {
      const { folderId } = await save(() => c.moveToFolder(slug, folder), { need: ["ok", "folderId"], doubt }).catch(error => {
        throw answer(error)?.status === 409 ? new Error(t("the folder was shared meanwhile, so filing there would change who can open the artifact")) : error;
      });
      return { folderId };
    }, read: async slug => {
      const { folders, assign } = await c.listFolders(), now = folders.find(row => row.id === assign[slug]);
      return now?.id === folder ? { folderId: folder } : differs(now ? folderText(now) : t("none"));
    } });
  }
  const used = key ? await wasUsed(c, key) : undefined;
  return async ({ slug, versionId }: { slug: string; versionId?: string }, replayed = false) => {
    // Somebody may have changed what an earlier call saved, so a repeated one only looks.
    const again = used ?? replayed, saved: { tags?: string[]; newTags?: string[]; preview?: { source: string }; folderId?: string } = {}, missing: { what: string; line: string; next?: string; inspect?: boolean }[] = [];
    for (const step of steps) {
      const { name, command, preview, operands = [] } = step;
      let observed: SitePreview | undefined;
      try {
        if (step.preview) {
          if (!versionId) throw new Error(t("The server did not identify the published version."));
          const now = await c.sitePreview(slug);
          if (!Number.isSafeInteger(now.revision) || now.revision < 0) throw new Error(t("The server did not identify the preview revision."));
          observed = now;
          Object.assign(saved, await step.apply(slug, versionId, now, again));
        } else Object.assign(saved, await (again ? step.read(slug) : step.write(slug)));
      } catch (error) {
        // Never turn a guarded failure into an unconditional write in the suggested command.
        const inspect = preview && (!observed || answer(error)?.status === 409 ||
          (!again && observed.source !== "auto" && !(observed.source === "default" && observed.revision === 0)));
        const guard = observed && versionId ? " --expected-version=" + quote(versionId) + " --expected-preview-revision=" + observed.revision : "";
        const repair = session.repair(inspect ? "preview" : command + guard, slug, ...operands);
        missing.push({ what: name + ": " + oneLine(describe(error).message), inspect, ...repair });
      }
    }
    const lines = [...saved.tags ? ["  " + t("tags: {tags}", { tags: saved.tags.join(", ") })] : [], ...saved.preview ? ["  " + t("card: {source}", { source: saved.preview.source })] : [], ...saved.folderId ? ["  " + t("folder: {folder}", { folder: saved.folderId })] : []];
    const error = missing.length ? new CliError([t(missing.some(row => row.inspect) ? "The artifact was published. Check the current preview before replacing it." : again ? "An earlier attempt may have saved this, and somebody may have changed it since, so what is there now was not replaced. Not as you asked, or not known:" : "The artifact was published, but not everything was saved with it. These commands finish it, and publish nothing:"),
      ...missing.flatMap(({ what, line, inspect }) => ["  " + what, "    " + t(inspect ? "Inspect with: {line}" : again ? "Only if yours should replace it: {line}" : "Finish it with: {line}", { line })])].join("\n"), EXIT.partly, { next: missing.length === 1 && !again ? missing[0].next : undefined }) : undefined;
    return { fields: { ...saved, notSaved: missing.map(row => row.what) }, lines: lines.map(oneLine), error };
  };
}
