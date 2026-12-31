/** `reslope folders` and `reslope pins`, and moving or deleting several artifacts at once. */
import { reads } from "./arguments.js";
import { severalCommands } from "./access-several.js";
import { adminTools, count } from "./admin-shared.js";
import { store, wrong } from "./admin-file.js";
import type { Session } from "./cli.js";
import type { Folder, FolderState, ReslopeClient } from "./client.js";
import { changedMeanwhile, impact, linkStops, linksStay, sharingCommands } from "./folder-sharing.js";
import { jsonText, oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { MAX_TAGS_PER_SITE, normalizeTag } from "./tag-format.js";

/** From packages/contracts/src/catalog/filing.ts and reconcile in src/lib/catalog/filing.ts. The server leaves out what is beyond them, and does not say so. */
const NAME = 40, FOLDERS = 50, FILED = 500;
/** From moveSchema in src/lib/application/account/sharing-move.ts. */
const MOVED = 100;

/** The name as the server saves it. */
const clean = (name: string) => name.trim().replace(/\s+/g, " ");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const folderText = ({ id, name }: Folder) => oneLine(`"${name}" (${id})`);
const tagged = ({ tags = [] }: Pick<Folder, "tags">) => tags.map(oneLine).join(", ");
const list = (slugs: string[]) => slugs.map(oneLine).join(", ");

/** Everything I own or work on. Without a limit the server sends it in one answer. */
async function mine(c: ReslopeClient) {
  const { owned = [], collaborating = [] } = await c.mySites();
  return new Map([...collaborating, ...owned].map(row => [row.slug, row.title]));
}

export function tools(session: Session) {
  const { next } = session, { say, save } = adminTools(session);
  /** For a change without a clear answer. `command` only reads. */
  const look = (command: string) => ({ next: command, doubt: () => t("The server did not confirm the change, so it may have been saved. Look before you repeat it: {command}", { command }) });
  /** Sends a confirmed change. The server refuses it with 409 when it would not do any more what was shown. */
  const settle = <T extends object>(send: () => Promise<T>, need: keyof T | (keyof T)[], command: string, refused = changedMeanwhile) => save(async () => {
    const saved = await send();
    return (saved as { applied?: unknown }).applied === false ? undefined : saved;
  }, { need: [need].flat() as (keyof T)[], ...look(command) }).catch(error => {
    if (answer(error)?.status !== 409) throw error;
    throw new CliError(refused, EXIT.changed, { cause: error, next: command });
  });
  function find(folders: Folder[], id: string) {
    const folder = folders.find(row => row.id === id);
    if (folder) return folder;
    throw new CliError(t("You have no folder with the ID {id}.", { id }), EXIT.failed, { code: "not_found", next: next("folders list") });
  }
  /** Sends one after the other, up to the first that fails. Throws only when it is certain that nothing was done. */
  async function inTurn<T extends object>(slugs: string[], send: (slug: string) => Promise<T>, need: keyof T, command: (slug: string) => string) {
    const done: string[] = [];
    for (const slug of slugs) {
      try { await save(() => send(slug), { need: [need], ...look(command(slug)) }); }
      catch (error) {
        // Only without a clear answer, save has made its own error.
        const lost = error instanceof CliError, status = answer(error)?.status;
        const reason = lost ? error.message : status === 404 || status === 410 ? t("it is not there, or you cannot open it") : status === 403 ? t("you are not allowed to") : describe(error).message;
        if (!done.length && !lost) throw new CliError(t("Nothing was changed. {slug}: {reason}", { slug, reason }), undefined, { cause: error });
        const failure = new CliError(t("Stopped at {slug}: {reason}", { slug, reason }), EXIT.partly, { cause: error, ...lost && { next: command(slug) } });
        return { done, unclear: lost ? [slug] : [], left: slugs.slice(done.length + Number(lost)), failure };
      }
      done.push(slug);
    }
    return { done, unclear: [], left: [] };
  }
  /** False only when it is certain that nothing changed. */
  const changed = ({ done, unclear }: { done: string[]; unclear: string[] }) => done.length > 0 || (unclear.length ? null : false);
  const line = (head: string, slugs: string[]) => slugs.length ? [t(head, { slugs: list(slugs) })] : [];
  return { say, save, look, settle, find, inTurn, changed, line };
}

/** Checks everything that the server would leave out without a word. */
function parseFolders(text: string) {
  let file: { v?: unknown; folders?: unknown; assign?: unknown } | null;
  try { file = JSON.parse(text); } catch { throw wrong([t("The file is not valid JSON.")]); }
  if (file?.v !== 1 || !Array.isArray(file.folders) || !file.assign || typeof file.assign !== "object" || Array.isArray(file.assign))
    throw wrong([t("This is not a file of \"folders export\": it needs \"v\": 1, the list \"folders\" and the object \"assign\".")]);
  const names = new Map<string, string>(), tags = new Map<string, string[]>(), problems: string[] = [], assigned = Object.entries(file.assign);
  if (file.folders.length > FOLDERS) problems.push(t("folders: {n} are too many. The server takes at most {max}.", { n: file.folders.length, max: FOLDERS }));
  if (assigned.length > FILED) problems.push(t("assign: {n} artifacts are too many for one file. The server takes at most {max}; split them into several files.", { n: assigned.length, max: FILED }));
  file.folders.forEach((row: Partial<Folder> | null, index) => {
    const { id, name, tags: words = [] } = row ?? {}, place = `folders[${index}]`, title = typeof name === "string" ? clean(name) : "";
    if (typeof id !== "string" || !id || id !== id.trim()) return problems.push(t("{place}: it needs an ID without spaces around it.", { place }));
    if (names.has(id)) problems.push(t("{place}: the ID {id} is there twice.", { place, id: oneLine(id) }));
    if (!title || title.length > NAME) problems.push(t("{place}: the name needs 1 to {max} characters.", { place, max: NAME }));
    const usable = Array.isArray(words) ? words.map(tag => typeof tag === "string" ? normalizeTag(tag) : null) : [null];
    if (usable.includes(null) || usable.length > MAX_TAGS_PER_SITE) problems.push(t("{place}: tags needs a list of at most {max} valid tags.", { place, max: MAX_TAGS_PER_SITE }));
    names.set(id, title);
    tags.set(id, usable.filter(tag => tag !== null));
  });
  const rows = assigned.map(([slug, id]) => {
    if (!slug || !names.has(id)) problems.push(t("assign: {slug} is in a folder that the file does not have.", { slug: oneLine(slug) || "\"\"" }));
    return { slug, folder: names.get(id) ?? "" };
  });
  if (problems.length) throw wrong(problems);
  // Of several with the same name, the server creates the first.
  return { rows, names: [...names.values()].filter((name, index, all) => all.findIndex(other => same(other, name)) === index),
    tags: (name: string) => tags.get([...names].find(([, other]) => same(other, name))?.[0] ?? "") ?? [],
    content: { v: 1, folders: [...names].map(([id, name]) => ({ id, name, ...tags.get(id)?.length && { tags: tags.get(id) } })), assign: file.assign as FolderState["assign"] } };
}

export function filing(session: Session) {
  const { program, io, client, emit, json, source, next, confirmation } = session, shared = tools(session), { say, save, look, settle, find, inTurn, changed, line } = shared;
  const listing = next.bind(null, "folders list"), sure = t("do it without asking");
  const folders = program.command("folders").description(t("Organize the connected personal account's library; operator credentials have no personal folders"));
  const taken = (folder: Folder) => new CliError(t("You already have a folder with this name: {folder}. Nothing was changed.", { folder: folderText(folder) }), EXIT.failed, { code: "folder_exists" });
  /** Another server would leave the tags out without a word. */
  async function tagging() {
    const c = client();
    if ((await c.features()).includes("folder-tags")) return c;
    throw new CliError(t("{base} has no tags for folders: its version is too old. Nothing was changed.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
  }
  function checkName(input: string) {
    const name = clean(input);
    if (!name || name.length > NAME) usage(t("A folder name needs 1 to {max} characters; this one has {n}", { max: NAME, n: name.length }));
    return name;
  }

  reads(folders.command("list")).description(t("List my flat folder labels with stable IDs and how many artifacts each has, and whether it is shared; save an ID for subsequent moves"))
    .option("--tag <tag>", t("only folders with this tag; repeat it for folders that have every one"), (tag: string, all: string[] = []) => [...all, tag])
    .action(async ({ tag: words = [] }: { tag?: string[] }) => {
      const wanted = words.map(tag => normalizeTag(tag) ?? usage(t("Not a valid tag: {tag}", { tag: oneLine(tag) }))), c = words.length ? await tagging() : client();
      const [state, artifacts, { sharedFolders, allShared }] = await Promise.all([c.listFolders(), mine(c), c.sharingSummary()]), filed = Object.values(state.assign);
      const rows = state.folders.filter(({ tags = [] }) => wanted.every(tag => tags.includes(tag))).map(row => ({ ...row, artifactCount: filed.filter(id => id === row.id).length, shared: sharedFolders.includes(row.id) }));
      const unfiled = [...artifacts.keys()].filter(slug => !Object.hasOwn(state.assign, slug)).length;
      emit({ scope: "mine", folders: rows, unfiled, libraryShared: allShared }, () => say([t("My folders ({n}):", { n: rows.length }),
        ...rows.map(row => `${row.id}  ${row.name}  (${count(row.artifactCount, "{n} artifact", "{n} artifacts")}${row.shared ? ", " + t("shared") : ""})${row.tags?.length ? "  " + tagged(row) : ""}`),
        t("In no folder: {n}", { n: unfiled }), ...allShared ? [t("Your whole library is shared.")] : []]));
    });

  folders.command("create").description(t("Create a folder and print its ID. Refuses a name you already have, in upper or lower case"))
    .argument("<name>", t("up to 40 characters"))
    .action(async (input: string) => {
      const name = checkName(input), c = client(), known = (await c.listFolders()).folders.find(row => same(row.name, name));
      if (known) throw taken(known);
      const folder = await save(async () => (await c.createFolder(name)).folder, { need: ["id"], ...look(listing()) });
      emit({ folder, changed: true }, () => say([t("Created the folder {folder}", { folder: folderText(folder) })]));
    });

  folders.command("rename").description(t("Rename a folder. What is in it stays"))
    .argument("<id>", t("folder ID from folders list")).argument("<name>", t("up to 40 characters"))
    .action(async (id: string, input: string) => {
      const name = checkName(input), c = client(), { folders: rows } = await c.listFolders(), before = find(rows, id), folder = { ...before, name };
      if (before.name === name) return emit({ folder, changed: false }, () => say([t("Nothing changed: {folder}", { folder: folderText(folder) })]));
      const other = rows.find(row => row.id !== id && same(row.name, name));
      if (other) throw taken(other);
      await save(() => c.renameFolder(id, name), { need: ["ok"], ...look(listing()) });
      emit({ folder, changed: true, before }, () => say([t("Renamed the folder {before} to {folder}", { before: folderText(before), folder: folderText(folder) })]));
    });

  folders.command("tags").description(t("Show or replace the tags of a folder. Only you see them"))
    .argument("<id>", t("folder ID from folders list")).argument("[tags...]", t("the complete new set, e.g. project:cloud type:report email (replaces current tags)"))
    .option("--clear", t("remove all tags from the folder"))
    .addHelpText("after", t("Tags are written as for artifacts, at most 20. Look at the ones in use first: reslope tags."))
    .action(async (id: string, words: string[], { clear }: { clear?: true }) => {
      if (clear && words.length) usage("Give tags or --clear, not both");
      const c = await tagging(), before = find((await c.listFolders()).folders, id), was = before.tags ?? [];
      const report = (folder: Folder, changed: boolean) => emit({ folder, changed, ...changed && { before } }, () => say([t("Tags of {folder}: {tags}", { folder: folderText(folder), tags: tagged(folder) || t("none") })]));
      if (!words.length && !clear) return report({ ...before, tags: was }, false);
      const { folder } = await save(() => c.setFolderTags(id, words), { need: ["folder"], ...look(listing()) });
      report(folder, String(folder.tags) !== String(was));
    });

  folders.command("delete").description(t("Delete a folder, and stop its sharing. The artifacts in it stay and are in no folder then"))
    .argument("<id>", t("folder ID from folders list")).option("--dry-run", t("show what would happen, and delete nothing")).option("--yes", sure)
    .addHelpText("after", t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. If the folder is shared, it shows first what changes for each artifact, as folders unshare does."))
    .action(async (id: string, { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), c = client();
      const inside = ({ assign }: FolderState) => Object.keys(assign).filter(slug => assign[slug] === id).sort();
      const [before, { sharedFolders }] = await Promise.all([c.listFolders(), c.sharingSummary()]), folder = find(before.folders, id), unfiled = inside(before);
      const stop = (confirmation?: string) => c.changeSharingScope(id, { enabled: false, deleteFolder: true, confirmation });
      const preview = sharedFolders.includes(id) ? await stop() : undefined, found = preview && await impact(c, preview);
      const effects = [count(unfiled.length, "{n} artifact will be in no folder.", "{n} artifacts will be in no folder."),
        ...found ? [t("No artifact is deleted."), linkStops(), linksStay()] : [t("No artifact is deleted, and who can open them stays as it is.")]];
      const report = (deleted: boolean) => emit({ folder, shared: !!found, deleted, unfiled, ...found?.details, effects, dryRun }, () => say([
        ...dryRun ? [t("Nothing was changed. This would happen:")] : [], t("Deleted the folder {folder}", { folder: folderText(folder) }), ...found?.lines ?? [], ...effects.map(text => "  " + text)]));
      if (dryRun) return report(false);
      await confirm([t(found ? "Stop sharing and delete the folder {folder}?" : "Delete the folder {folder}?", { folder: folderText(folder) }), ...found?.lines ?? [], ...effects]);
      if (!yes) {
        const now = await c.listFolders();
        if (now.folders.find(row => row.id === id)?.name !== folder.name || String(inside(now)) !== String(unfiled))
          throw new CliError("Nothing was deleted. The folder, or what is in it, is not as you saw it any more.", EXIT.changed, { next: listing() });
      }
      if (preview) await settle(() => stop(preview.confirmation), "applied", listing());
      else await settle(() => c.deleteFolder(id), "deleted", listing(), "Nothing was deleted. The folder was shared meanwhile, so look again.");
      report(true);
    });

  reads(folders.command("export")).description(t("Write my folders and what is in them as JSON, for folders import. Changes nothing"))
    .option("--out <file>", t("write to this new file, which only you can read (default: standard output)")).option("--force", t("replace the file if it exists"))
    .action(async ({ out: file, force }: { out?: string; force?: true }) => {
      if (force && file === undefined) usage("--force is for --out FILE");
      const { folders: rows, assign } = await client().listFolders(), text = jsonText({ v: 1, folders: rows, assign }, 2)!, artifacts = Object.keys(assign).length;
      if (file === undefined || file === "-") io.out(text);
      else {
        await store(file, text + "\n", force);
        emit({ file, folders: rows.length, artifacts }, () => say([t("Written to {file}: folders {folders}, artifacts {artifacts}", { file, folders: rows.length, artifacts })]));
      }
      if (artifacts > FILED) io.err(t("folders import takes at most {max} artifacts from one file, and this has {n}: split \"assign\" into several files first.", { max: FILED, n: artifacts }));
    });

  folders.command("import").description(t("Add the folders of a file, and file artifacts that are in no folder yet. Moves and removes nothing"))
    .argument("<file>", t("file of folders export, or - to read standard input")).option("--dry-run", t("show what would be added, and send nothing"))
    .addHelpText("after", t("Folders are matched by name, in upper or lower case; several with the same name become one. A new folder gets its tags, and one you already have keeps its own. An artifact that is in another folder stays there. A file with a mistake, more than 50 folders or more than 500 artifacts is refused with exit code 2. Exit code 5: an artifact or a folder is not as the file says; each is named with the reason."))
    .action(async (name: string, { dryRun }: { dryRun?: true }) => {
      const file = parseFolders(await source(name).catch((error: Error) => usage(t("Cannot read {name}: {message}", { name, message: error.message }))));
      const c = client(), [before, artifacts] = await Promise.all([c.listFolders(), mine(c)]);
      const has = ({ folders: rows }: FolderState, name: string) => rows.some(row => same(row.name, name));
      const places = ({ folders: rows, assign }: FolderState) => new Map(Object.entries(assign).map(([slug, id]) => [slug, rows.find(row => row.id === id)?.name ?? id]));
      const was = places(before), fits = (state: Map<string, string>, { slug, folder }: { slug: string; folder: string }) => same(state.get(slug) ?? "", folder);
      const missing = file.names.filter(name => !has(before, name)), rest = file.rows.filter(row => !fits(was, row)), possible = rest.filter(({ slug }) => !was.has(slug) && artifacts.has(slug));
      if (before.folders.length + missing.length > FOLDERS) throw wrong([t("You have {n} folders and the file adds {more}. The server takes at most {max}, so nothing was sent.", { n: before.folders.length, more: missing.length, max: FOLDERS })]);
      const reasons = (rows: typeof rest, state: Map<string, string>) => rows.map(row => ({ ...row, reason: state.has(row.slug) ? t("it is in the folder {folder}", { folder: `"${state.get(row.slug)}"` })
        : artifacts.has(row.slug) ? t("the server did not file it; its folder may be shared") : t("it is not in your library") }));
      const report = (result: { changed: boolean; created: string[]; filed: typeof rest; alreadyFiled: number; notFiled: ReturnType<typeof reasons>; notCreated: string[]; tagsNotSaved: string[]; notChecked?: string }) =>
        emit({ ...result, dryRun }, () => say([...dryRun ? [t("Nothing was sent. This would happen:")] : [],
          t("Folders created: {n}", { n: result.created.length }), ...result.created.map(name => "  " + name), t("Artifacts filed: {n}", { n: result.filed.length }), ...result.filed.map(({ slug, folder }) => `  ${slug}  ${folder}`),
          t("Already filed as in the file: {n}", { n: result.alreadyFiled }), ...result.notCreated.map(name => t("Not created: {name}", { name })), ...result.tagsNotSaved.map(name => t("Created without its tags: {name}", { name })),
          ...result.notFiled.map(({ slug, folder, reason }) => t("Not filed: {slug} in {folder}: {reason}", { slug, folder: `"${folder}"`, reason })), ...result.notChecked ? [t("Not checked: {line}", { line: result.notChecked })] : []]));
      if (dryRun) return report({ changed: missing.length + possible.length > 0, created: missing, filed: possible, alreadyFiled: file.rows.length - rest.length, notCreated: [], tagsNotSaved: [], notFiled: reasons(rest.filter(row => !possible.includes(row)), was),
        notChecked: t("The server files nothing into a folder that is shared.") });
      let after = before, sent = false;
      if (missing.length || possible.length) {
        const check = name === "-" ? next("folders export") : next("folders import --dry-run", name), { report: { foldersCreated, sitesFiled } } = await save(() => c.importFolders(file.content), { need: ["report"], ...look(check) });
        sent = foldersCreated !== 0 || sitesFiled !== 0;
        after = await c.listFolders().catch(error => {
          throw new CliError(t("The server accepted the import, but what it filed could not be checked: {reason}\nLook: {command}", { reason: describe(error).message, command: check }), EXIT.failed, { cause: error, code: "not_checked", next: check, denied: false });
        });
      }
      // Every row, because somebody can also move one meanwhile that was filed as in the file.
      const now = places(after), notFiled = reasons(file.rows.filter(row => !fits(now, row)), now), notCreated = file.names.filter(name => !has(after, name));
      const tagsNotSaved = missing.filter(name => { const made = after.folders.find(row => same(row.name, name)); return made && !file.tags(name).every(tag => made.tags?.includes(tag)); });
      report({ changed: sent, created: missing.filter(name => has(after, name)), filed: rest.filter(row => fits(now, row)), alreadyFiled: file.rows.filter(row => fits(was, row) && fits(now, row)).length, notFiled, notCreated, tagsNotSaved });
      if (tagsNotSaved.length && !notFiled.length && !notCreated.length) throw new CliError(t("Not everything is as the file says. Folders without their tags: {folders}.", { folders: tagsNotSaved.length }), EXIT.partly);
      if (notFiled.length || notCreated.length) throw new CliError(t("Not everything is as the file says. Not filed: {artifacts}. Folders not created: {folders}.", { artifacts: notFiled.length, folders: notCreated.length }), EXIT.partly);
    });

  sharingCommands(session, folders, shared);
  severalCommands(session, shared);

  const pins = program.command("pins").description(t("Pin artifacts to the top of my library; only I see my pins")), pinned = next.bind(null, "pins list");
  reads(pins.command("list")).description(t("List my pinned artifacts, the last pinned first"))
    .action(async () => {
      const c = client(), [{ slugs }, artifacts] = await Promise.all([c.pins(), mine(c)]), rows = slugs.map(slug => ({ slug, title: artifacts.get(slug) ?? null }));
      emit({ pins: rows }, () => say([t("Pinned ({n}):", { n: rows.length }), ...rows.map(({ slug, title }) => `${slug}  ${title ?? t("(not in my library)")}`)]));
    });
  pins.command("add").description(t("Pin artifacts, one after the other, so that the last one is on top. One that is pinned already only moves to the top"))
    .argument("<slug...>", t("artifact identifiers"))
    .action(async (names: string[]) => {
      const c = client(), before = (await c.pins()).slugs, result = await inTurn([...new Set(names)], slug => c.pin(slug), "pinned", () => pinned());
      const { done, unclear, left, failure } = result, again = done.filter(slug => before.includes(slug));
      const stillPinned = left.filter(slug => before.includes(slug)), notPinned = left.filter(slug => !before.includes(slug));
      emit({ pinned: done, pinnedBefore: again, unclear, stillPinned, notPinned, changed: changed(result) }, () => say([...line("Pinned: {slugs}", done.filter(slug => !again.includes(slug))),
        ...line("Was pinned already, now pinned again: {slugs}", again), ...line("May be pinned: {slugs}", unclear), ...line("Still pinned as before: {slugs}", stillPinned), ...line("Not pinned: {slugs}", notPinned)]));
      if (failure) throw failure;
    });
  pins.command("remove").description(t("Unpin artifacts. The artifacts stay"))
    .argument("<slug...>", t("artifact identifiers"))
    .action(async (names: string[]) => {
      // The server also confirms this for an artifact that is not pinned, or that does not exist.
      const c = client(), before = (await c.pins()).slugs, slugs = [...new Set(names)], wasNotPinned = slugs.filter(slug => !before.includes(slug));
      const result = await inTurn(slugs.filter(slug => before.includes(slug)), slug => c.unpin(slug), "slug", () => pinned()), { done, unclear, left, failure } = result;
      emit({ removed: done, wasNotPinned, unclear, notRemoved: left, changed: changed(result) }, () => say([...line("Unpinned: {slugs}", done), ...line("Was not pinned: {slugs}", wasNotPinned),
        ...line("May still be pinned: {slugs}", unclear), ...line("Still pinned: {slugs}", left)]));
      if (failure) throw failure;
    });

  /** Files artifacts, all or none. If that changes how one of them is shared, it says so and needs a yes. */
  return async function move(slugs: string[], folderId: string | null, { confirm, dryRun }: { confirm?: true; dryRun?: true } = {}) {
    if (slugs.length > MOVED) usage(t("At most {max} artifacts can be moved at once; these are {n}", { max: MOVED, n: slugs.length }));
    const c = client(), preview = await c.moveArtifacts(slugs, folderId).catch(async error => {
      if (answer(error)?.status !== 404) throw error;
      // The server does not say which one it did not find.
      if (folderId !== null) find((await c.listFolders()).folders, folderId);
      const artifacts = await mine(c), missing = slugs.filter(slug => !artifacts.has(slug));
      throw new CliError(missing.length ? t("Nothing was moved. Not in your library: {slugs}", { slugs: list(missing) }) : "Nothing was moved. The server did not find one of the artifacts.", EXIT.failed, { cause: error, code: "not_found" });
    });
    const { lines, details } = await impact(c, preview), sharing = details.artifacts.length > 0;
    const state = await c.listFolders(), folder = folderId === null ? null : find(state.folders, folderId), place = { folder: folder ? folderText(folder) : "" };
    const alreadyThere = slugs.filter(slug => (Object.hasOwn(state.assign, slug) ? state.assign[slug] : null) === folderId), moved = slugs.filter(slug => !alreadyThere.includes(slug));
    if (sharing && !dryRun && !confirm) {
      if (json() || !io.ask) throw new CliError([t("Nothing was moved, because it would change how these artifacts are shared. To move them all the same, add --confirm."), ...lines].join("\n"), EXIT.usage, { code: "sharing_would_change" });
      await confirmation()([t(folder ? "Move to {folder}: {slugs}?" : "Move out of their folders: {slugs}?", { ...place, slugs: list(moved) }), ...lines, linksStay()]);
    }
    if (moved.length && !dryRun) await settle(() => c.moveArtifacts(slugs, folderId, preview.confirmation), "applied", next("folders export"),
      "Nothing was moved. One of the artifacts, its folder or its sharing changed meanwhile.");
    emit({ slug: slugs.length === 1 ? slugs[0] : undefined, folderId, folder: folder?.name ?? null, moved, alreadyThere, ownedByOthers: preview.excluded, changed: moved.length > 0, dryRun, ...sharing && { sharing: details } }, () => say([
      ...dryRun ? [t("Nothing was changed. This would happen:")] : [],
      ...line(folder ? "Moved to {folder}: {slugs}" : "Moved out of their folders: {slugs}", moved).map(text => t(text, place)), ...line("Already there: {slugs}", alreadyThere),
      ...preview.excluded ? [t("Belonging to other people, so filed only for you: {n}", { n: preview.excluded })] : [], ...sharing ? [...lines, linksStay()] : [t("Who can open them stays as it is.")]]));
  };
}

export function deleting(session: Session) {
  const { program, client, emit, out, next, confirmation } = session, { say, inTurn, changed, line } = tools(session);
  program.command("delete").description(t("Delete artifacts you own. Several are shown first, and need a yes")).argument("<slug...>", t("artifact identifiers"))
    .option("--dry-run", t("show what would be deleted, and delete nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("One artifact is deleted without a question. For several, it asks in a terminal without --yes, and stops with exit code 2 elsewhere and with --json. All are read first: if one is missing or not yours to delete, nothing is deleted. Then they are deleted one by one, up to the first that fails (exit code 5). An administrator of the server can bring a deleted artifact back for a while: reslope admin artifacts undelete SLUG"))
    .action(async (names: string[], { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const slugs = [...new Set(names)];
      if (slugs.length === 1 && !dryRun) return emit(await client().delete(slugs[0]), () => out("Deleted " + slugs[0]));
      const confirm = confirmation(yes ?? dryRun), c = client(), artifacts: { slug: string; title: string }[] = [], problems: string[] = [];
      let cause: unknown;
      for (const slug of slugs) {
        try {
          const { title, permissions } = await c.deletable(slug);
          if (permissions?.canDelete === true) artifacts.push({ slug, title });
          else problems.push(t("{slug}: it is not yours to delete", { slug }));
        } catch (error) {
          const status = answer(error)?.status;
          if (status !== 403 && status !== 404 && status !== 410) throw error;
          cause ??= error;
          problems.push(status === 410 ? t("{slug}: an administrator took it down", { slug }) : t("{slug}: it is not there, or you cannot open it", { slug }));
        }
      }
      if (problems.length) throw new CliError([t("Nothing was deleted."), ...problems.map(oneLine)].join("\n"), EXIT.failed, { cause, code: "not_deletable", denied: true });
      const effects = [t("Nobody can open them any more, and their links stop working."), t("An administrator of the server can bring one back for a while: {command}", { command: "reslope admin artifacts undelete SLUG" })];
      const rows = artifacts.map(({ slug, title }) => `  ${slug}  ${title}`);
      if (dryRun) return emit({ artifacts, deleted: [], unclear: [], notDeleted: slugs, effects, dryRun }, () => say([t("Nothing was sent. This would be deleted:"), ...rows, ...effects]));
      await confirm([t("Delete these {n} artifacts?", { n: slugs.length }), ...rows, ...effects]);
      const result = await inTurn(slugs, slug => c.delete(slug), "deleted", slug => next("info", slug)), { done, unclear, left, failure } = result;
      emit({ artifacts, deleted: done, unclear, notDeleted: left, effects, changed: changed(result) }, () => say([...line("Deleted: {slugs}", done), ...line("May be deleted: {slugs}", unclear),
        ...line("Not deleted: {slugs}", left), ...done.length || unclear.length ? effects : []]));
      if (failure) throw failure;
    });
}
