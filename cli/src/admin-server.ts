/** `reslope admin tag-groups`, `admin preview-key` and `admin maintenance`. */
import { Argument, type Command } from "commander";
import { reads } from "./arguments.js";
import { cleaning, invalid, readSettings } from "./admin-config.js";
import { count, when, type AdminTools, type Save } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { PreviewKey, ReslopeClient, TagGroup } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";

interface Flags { dryRun?: true; yes?: true }

export function administerServer(admin: Command, session: Session, tools: AdminTools) {
  tagGroups(admin, session, tools);
  previewKey(admin, session, tools);
  maintenance(admin, session, tools);
}
const sure = () => t("do it without asking"), asks = () => t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json.");

/** The name of a group as the server saves it, or null: normalizeGroupName in packages/contracts/src/tag-format.ts. */
export function groupNormal(input: string) {
  const name = input.trim().toLowerCase().replace(/\s+/g, "-");
  return /^[a-z0-9][a-z0-9_-]{0,23}$/.test(name) ? name : null;
}
/** Without a label the server has no such group. */
type Group = { name: string; label: string | null };
const groupLine = ({ name, label }: Group) => label === null ? t("{name} is not a tag group", { name: oneLine(name) }) : [name, label].map(oneLine).join("\t");
/** What it means to add a group, or to give one that exists another label. */
export const groupEffects = ({ name, label: old }: Group, label: string) => old === null ? [
  t("People see \"{label}\" as a filter for tags such as {name}:value. Tags like that which exist already belong to it.", { label, name }),
  t("Whoever can edit an artifact, and their agents, can add new tags to the group."),
] : [t("The group exists already. People see \"{label}\" instead of \"{old}\". Its name and all tags stay.", { label, old })];
/** What it means to remove a group. */
export const ungrouped = ({ name, label }: Group) => [
  t("No artifact loses a tag: tags such as {name}:value stay as plain tags, and can still be searched for.", { name }),
  t("The filter \"{label}\" disappears for everybody. If you add the group again, it comes back with the same tags, at the end of the list.", { label: label! }),
];
export const readGroup = async (c: ReslopeClient, name: string): Promise<Group> => (await c.tagGroups()).groups.find(row => row.name === name) ?? { name, label: null };
/** False if somebody else was faster, which `gone` finds out. */
export async function dropGroup(c: ReslopeClient, save: Save, name: string, gone: () => Promise<boolean>) {
  let left: TagGroup[];
  try { ({ groups: left } = await save(() => c.removeTagGroup(name), { need: ["groups"] })); }
  catch (error) {
    if (answer(error)?.status === 404 && await gone()) return false;
    throw error;
  }
  const again = left.find(row => row.name === name);
  if (again) throw new CliError(t("The group was removed, but somebody else added it again: {group}", { group: groupLine(again) }), EXIT.changed);
  return true;
}
export async function sendGroup(c: ReslopeClient, save: Save, { name, label }: TagGroup) {
  const { group } = await save(() => c.addTagGroup(name, label), { need: ["group"] });
  if (group.label !== label) throw new CliError(t("The change was saved, but somebody else changed the group again: {group}", { group: groupLine(group) }), EXIT.changed);
  return group;
}

function tagGroups(admin: Command, { emit, io, confirmation }: Session, { asAdmin, save, reports }: AdminTools) {
  const view = ({ name, label }: Group) => ({ name, label });
  const { changed: report, unchanged } = reports<Group>("tagGroup", { view, line: groupLine, name: ({ name, label }) => oneLine(label === null ? name : `${name} (${label})`) });
  const groups = admin.command("tag-groups").description(t("List, add, rename and remove the groups that tags such as project:cloud are sorted into"));
  const groupName = (input: string) => groupNormal(input) ?? usage("The name of a group has 1 to 24 letters, digits, - and _");

  reads(groups.command("list")).description(t("List the tag groups with their labels, in the order people see them"))
    .action(() => asAdmin(async c => {
      const { groups } = await c.tagGroups();
      emit({ tagGroups: groups.map(view) }, () => groups.length ? groups.forEach(row => io.out(groupLine(row))) : io.out(t("No tag groups.")));
    }));

  groups.command("add").description(t("Add a tag group, or give an existing one another label"))
    .argument("<name>", t("the part before the colon, such as project in project:cloud"))
    .option("--label <text>", t("what people see (1-40 characters; default: the name with a capital letter)"))
    .option("--dry-run", t("show what would happen, and send no change"))
    .addHelpText("after", t("A group that exists keeps its label unless you give another one with --label."))
    .action((input: string, { label: given, dryRun }: { label?: string; dryRun?: true }) => {
      const name = groupName(input), label = given?.trim();
      if (label !== undefined && (!label || label.length > 40)) usage("The label of a group has 1 to 40 characters");
      return asAdmin(async c => {
        const before = await readGroup(c, name);
        // The server would overwrite the label, also with its default.
        if (before.label !== null && (label === undefined || label === before.label)) return unchanged(before);
        const after = { name, label: label ?? name[0].toUpperCase() + name.slice(1) }, title = before.label === null ? t("Tag group added") : t("Tag group renamed");
        const effects = groupEffects(before, after.label);
        if (dryRun) return report({ title, before, after, effects, dryRun });
        report({ title, before, after: await sendGroup(c, save, after), effects });
      });
    });

  groups.command("remove").description(t("Remove a tag group. Its tags stay on the artifacts"))
    .argument("<name>", t("name of the group")).option("--dry-run", t("show what would happen, and send no change")).option("--yes", sure()).addHelpText("after", asks())
    .action((input: string, { dryRun, yes }: Flags) => {
      const name = groupName(input), confirm = confirmation(yes ?? dryRun);
      return asAdmin(async c => {
        const before = await readGroup(c, name), after = { name, label: null }, title = t("Tag group removed");
        if (before.label === null) return unchanged(before);
        const effects = ungrouped(before);
        if (dryRun) return report({ title, before, after, effects, dryRun });
        await confirm([t("Remove the tag group {group}?", { group: `${name} (${before.label})` }), ...effects]);
        if (!yes) {
          const now = await readGroup(c, name);
          if (now.label === null) return unchanged(now);
          if (now.label !== before.label) throw new CliError(t("Nothing was changed. The group is not as you saw it any more: {group}", { group: groupLine(now) }), EXIT.changed);
        }
        if (!await dropGroup(c, save, name, async () => (await readGroup(c, name)).label === null)) return unchanged(after);
        report({ title, before, after, effects });
      });
    });
}

/** Before a rotation nobody knows the next revision. */
type Key = PreviewKey | { revision: null; updatedAt: null };

function previewKey(admin: Command, { emit, io, confirmation, next }: Session, { asAdmin, save, reports }: AdminTools) {
  // The server never sends the secret. If it ever did, it would stop here.
  const view = ({ revision, updatedAt }: Key) => ({ revision, updatedAt });
  const name = ({ revision, updatedAt }: Key) => oneLine(revision === null ? t("a new key") : t("revision {revision}, made {date}", { revision, date: when(updatedAt) }));
  const { changed: report } = reports<Key>("previewKey", { view, line: name, name });
  const key = admin.command("preview-key").description(t("See the age of the key behind the addresses of previews, and replace it"));

  reads(key.command("status")).description(t("Show the revision of the key and when it was made. The secret itself is never shown"))
    .action(() => asAdmin(async c => {
      const status = await c.previewKey();
      emit({ previewKey: view(status) }, () => io.out(t("Preview key: {key}", { key: name(status) })));
    }));

  key.command("rotate").description(t("Replace the key: every preview address in use stops working at once"))
    .option("--dry-run", t("show the key and what would happen, and send no change")).option("--yes", sure())
    .addHelpText("after", asks() + " " + t("Every successful call replaces the key again. After a call without an answer, look at \"admin preview-key status\" before you repeat it."))
    .action(({ dryRun, yes }: Flags) => {
      const confirm = confirmation(yes ?? dryRun);
      return asAdmin(async c => {
        const before = await c.previewKey(), title = t("Preview key replaced");
        const effects = [
          t("Every preview address in use stops working at once, for everybody. People who have an artifact open reload the page."),
          t("Whoever reads shared data or searches in files page by page may have to start again from the first page."),
          t("Artifacts, links, passcodes, sign-ins and tokens stay as they are."),
          t("The old key cannot come back."),
        ];
        if (dryRun) return report({ title, before, after: { revision: null, updatedAt: null }, effects, dryRun });
        await confirm([t("Replace the preview key, {key}?", { key: name(before) }), ...effects]);
        const look = next("admin preview-key status");
        const doubt = async () => {
          const now = await c.previewKey().catch(() => undefined), values = { old: before.revision, now: now?.revision ?? "", look };
          if (!now?.revision) return t("The server did not confirm the change, and the revision cannot be read, so nobody knows whether the key was replaced. Look with {look}: if the revision is not {old} any more, it was.", values);
          return now.revision === before.revision ? t("The server did not confirm the change. The revision was still {old} when it was read, but the first request may still finish. Look again with {look} before you decide.", values)
            : t("The server did not confirm the change, but the revision changed from {old} to {now}: the key was replaced, by this command or by somebody else at the same time. Do not repeat the command, or it is replaced again.", values);
        };
        try { report({ title, before, after: await save(() => c.rotatePreviewKey(before.revision), { need: ["revision", "updatedAt"], doubt }), effects }); }
        catch (error) {
          if (answer(error)?.status !== 409) throw error;
          throw new CliError(describe(error).message + "\n" + t("Somebody else replaced the key meanwhile, and this command changed nothing."), EXIT.changed, { cause: error, next: look });
        }
      });
    });
}

type Result = Record<string, unknown>;
interface Task {
  /** What it does and for good, and which setting decides. */
  effects: string[];
  /** The setting with the number of days that decides. */
  setting?: string;
  /** With 0 days, nothing happens. */
  off?: string;
  /** Without it the task removes nothing, so nobody is asked. */
  question?: string;
  summary(result: Result): string[];
  /** How many things failed. The next run tries them again. */
  failed?(result: Result): number;
  more?(result: Result): boolean;
}
const n = (value: unknown) => typeof value === "number" ? value : 0;
/**
 * The jobs in src/lib/application/account/administration.ts, with their limits: src/lib/{admin,audit-retention,upload-session,reconcile}.ts,
 * src/lib/db-sites.ts, src/lib/discussions/images.ts and src/lib/retrieval/content-index.ts.
 */
const tasks: Record<string, Task> = {
  "purge-deleted": {
    question: "Remove the files of deleted artifacts for good?",
    effects: [
      t("Artifacts that were deleted longer ago than RESLOPE_DELETED_RETENTION_DAYS lose their files, comments and shared data for good. Nobody can recover them after that."),
      t("A removal that has begun is finished, whatever the setting says now."),
      t("The setup in \"reslope admin status\" shows the number of days, and \"reslope admin artifacts list --state deleted\" the artifacts."),
    ],
    summary: ({ purged }) => [count(n(purged), "{n} artifact was removed for good.", "{n} artifacts were removed for good.")],
    failed: ({ errors }) => n(errors), more: ({ purged, errors }) => n(purged) + n(errors) >= 100,
  },
  "expire-anonymous": {
    question: "Delete old artifacts without an owner?", setting: "anonSiteTtlDays",
    effects: [
      t("Artifacts that were published without an account, that nobody took over and nobody changed for that long, are deleted."),
      t("\"admin artifacts undelete\" brings one back until the server starts to remove its files."),
    ],
    off: t("It is 0, so nothing is deleted."),
    summary: ({ expired }) => [count(n(expired), "{n} artifact was deleted.", "{n} artifacts were deleted.")], more: ({ expired }) => n(expired) >= 500,
  },
  "prune-audit": {
    question: "Remove old entries of the logs for good?", setting: "auditRetentionDays",
    effects: [t("Older entries are removed for good, from the log of the administrators, of the artifacts and of the permissions. Nobody can bring them back.")],
    off: t("It is 0, so nothing is removed."),
    summary: ({ deleted }) => {
      const { admin_log, audit_log, rbac_audit } = (deleted ?? {}) as Result;
      return [t("Removed for good: {admin} entries of the log of the administrators, {artifacts} of the artifacts and {permissions} of the permissions.", { admin: n(admin_log), artifacts: n(audit_log), permissions: n(rbac_audit) })];
    },
    more: ({ budgetExhausted }) => budgetExhausted === true,
  },
  "sweep-uploads": {
    question: "Remove unfinished uploads for good?",
    effects: [t("Uploads that began more than 6 hours ago and were never published lose their files for good. No setting decides this.")],
    summary: ({ swept }) => [count(n(swept), "{n} unfinished upload was older than 6 hours.", "{n} unfinished uploads were older than 6 hours.")],
  },
  "backfill-text": {
    effects: [t("The search reads the text of artifacts that it does not know yet. Nothing is removed.")],
    summary: ({ indexed, failed }) => [count(n(indexed), "{n} artifact was read for the search.", "{n} artifacts were read for the search."), ...n(failed) ? [t("Not readable: {n}", { n: n(failed) })] : []],
    failed: ({ failed }) => n(failed), more: ({ remaining }) => n(remaining) > 0,
  },
  reconcile: {
    question: "Remove stored files that nothing uses for good?",
    effects: [
      t("Stored files that belong to no artifact, no version and no open upload are removed for good, once they are an hour old. Deleted artifacts that can still be recovered keep theirs."),
      t("Pictures of comments that nobody can see any more go too, also those uploaded for a comment that was not sent within 7 days. The preview does not count them. No setting decides this."),
    ],
    summary: result => {
      const { dryRun, scannedVersions, orphanVersions, skippedByGrace, deletedVersions, orphanContentObjects } = result, old = n(orphanVersions) - n(skippedByGrace);
      return [
        t("Stored versions: {all}. Not used by anything: {unused}, of which {young} are not an hour old and stay.", { all: n(scannedVersions), unused: n(orphanVersions), young: n(skippedByGrace) }),
        dryRun ? t("Would be removed for good: {n} versions", { n: old }) : t("Removed for good: {n} versions", { n: n(deletedVersions) }),
        ...typeof orphanContentObjects === "number" ? [dryRun ? t("Would be removed as well: {n} shared content objects", { n: orphanContentObjects }) : t("Removed as well: {n} shared content objects", { n: orphanContentObjects })] : [],
      ];
    },
    failed: ({ errors }) => n(errors),
  },
};
/** As in packages/ui/admin/system.tsx. One request reads for about 25 seconds. */
const PASSES = 40;

function maintenance(admin: Command, { emit, confirmation }: Session, { asAdmin, save, say }: AdminTools) {
  const group = admin.command("maintenance").description(t("Run a maintenance task of the server now"));
  group.command("run").description(t("Run one task now. The server also runs all of them itself, except reconcile"))
    .addArgument(new Argument("<task>", t("purge-deleted, expire-anonymous, prune-audit, sweep-uploads, backfill-text or reconcile")).choices(Object.keys(tasks)))
    .option("--dry-run", t("only for reconcile: count what would be removed, and remove nothing")).option("--yes", sure())
    .addHelpText("after", asks() + " " + t("backfill-text removes nothing and does not ask.") + " " + t(cleaning) + "\n\n" + Object.entries(tasks).map(([name, { effects, setting }]) =>
      [name + ":", ...setting ? [t("The setting {setting} decides.", { setting })] : [], ...effects].join(" ")).join("\n"))
    .action((name: string, { dryRun, yes }: Flags) => {
      const task = tasks[name], { question, setting, off, summary, failed, more } = task;
      if (dryRun && name !== "reconcile") usage(t("The server has no preview for {task}, only for reconcile. Nothing was sent. What it does: reslope admin maintenance run --help", { task: name }));
      const confirm = question ? confirmation(yes ?? dryRun, name === "reconcile") : undefined;
      return asAdmin(async c => {
        const readDays = async () => {
          const row = setting === undefined ? undefined : (await readSettings(c)).find(row => row.key === setting);
          // The logs are safe from a saved value that is not valid. Old artifacts are not: there the environment counts.
          return row && name === "prune-audit" && invalid(row) ? t("not a valid number of") : row?.value;
        };
        const days = await readDays();
        const effects = [...setting === undefined ? [] : [t("The setting {setting} decides: {days} days.", { setting, days: days ?? "?" }) + (days === 0 ? " " + off : typeof days === "string" ? " " + t("Until that is corrected, nothing is removed.") : "")], ...task.effects];
        if (confirm && !dryRun) {
          await confirm([t(question!), ...effects]);
          const now = yes ? days : await readDays();
          if (now !== days) throw new CliError(t("Nothing was sent. The setting {setting} is not as you saw it any more: {days} days", { setting: setting!, days: now ?? "?" }), EXIT.changed);
        }
        /** `dryRun` is always said for reconcile: what the server does without it is not the same at all its addresses. */
        const once = async () => (await save(() => c.runMaintenance(name, name === "reconcile" ? !!dryRun : undefined), { need: ["result"],
          doubt: () => question && !dryRun ? t("The server did not confirm the end of the task, so it may have run, in full or in part, or still be running. You can run it again: what is gone already does not matter to it.") : t("The server did not confirm the end of the task. You can run it again.") })).result;
        const show = (result: Result) => {
          const left = more?.(result) ?? false;
          emit({ task: name, dryRun, effects, result, moreMayRemain: left }, () => say([
            ...dryRun ? [t("Nothing was removed. This would happen:")] : [], ...summary(result), ...dryRun ? effects.map(line => "  " + line) : [],
            ...left ? [t("There may be more. Run the command again.")] : [],
          ]));
        };
        let result = await once();
        if (name === "backfill-text") for (let pass = 1, read = n(result.indexed); pass < PASSES && read && n(result.remaining); pass++) {
          let part: Result;
          try { part = await once(); }
          catch (error) {
            show(result);
            throw new CliError(t("The text was read only in part, because a later pass failed.") + "\n" + describe(error).message, EXIT.partly, { cause: error });
          }
          // Each pass tries again what failed before, so only the last number counts.
          result = { ...part, indexed: n(result.indexed) + n(part.indexed), skipped: n(result.skipped) + n(part.skipped) };
          read = n(part.indexed);
        }
        show(result);
        const errors = failed?.(result) ?? 0;
        if (errors) throw new CliError([count(errors, "{n} item failed.", "{n} items failed."), ...question ? [t("What failed may already be partly removed and impossible to recover.")] : [], t("The log of the server may have the reason. The next run tries again.")].join(" "), EXIT.partly);
      });
    });
}
