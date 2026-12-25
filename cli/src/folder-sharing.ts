/** `reslope folders sharing`, `share` and `unshare`, and what every change to the sharing of a folder, of the library or by a move means. */
import { Option, type Command } from "commander";
import type { Save } from "./admin-shared.js";
import { audienceHelp, audiences, audienceText, opensFurther, ourWord, serverWord, type Audience } from "./audience.js";
import type { Session } from "./cli.js";
import type { FollowedPolicy, ReslopeClient, ScopeSettings, SharingPreview } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";

/** From src/lib/application/account/sharing-summary.ts, which leaves out what is beyond it. */
const STATES = 100;
const samePolicy = (a: FollowedPolicy, b: FollowedPolicy) => a.audience === b.audience && a.comments === b.comments;
const policyText = ({ audience, comments }: FollowedPolicy, workspace?: string) =>
  audienceText(audience) + (audience === "tenant" && workspace ? ` "${workspace}"` : "") + ", " + t(comments ? "comments on" : "comments off");
const origins: Record<string, string> = { manual: "set by hand", folder: "follows the folder {name}", all: "follows your whole library", default: "follows your sharing defaults" };
const originText = (source: string, name: string | null) => t(origins[source] ?? source, { name: `"${name}"` });

/** What a preview means for each artifact. It is the same for the question, for --dry-run and for the answer. */
export async function impact(c: ReslopeClient, preview: SharingPreview) {
  if (typeof preview.confirmation !== "string" || !Array.isArray(preview.items)) throw new CliError("Nothing was changed. The server did not say what this would change.");
  // The preview does not say what an artifact follows now. Should that change before the confirmation, the server refuses it.
  const { items } = preview, now: Awaited<ReturnType<ReslopeClient["sharingSummary"]>>["states"] = {};
  for (let at = 0; at < items.length; at += STATES) Object.assign(now, (await c.sharingSummary(items.slice(at, at + STATES).map(({ slug }) => slug))).states);
  const rows = items.map(({ slug, title, tenantName, before, after, source, sourceName }) => {
    const from = now[slug], opened = opensFurther(before.audience, after.audience);
    const text = oneLine(`  ${slug} "${title}": ${policyText(before, tenantName)}${from ? ` (${originText(from.source, from.sourceName)})` : ""} -> ${policyText(after, tenantName)} (${
      source === "manual" ? t("follows nothing") : originText(source, sourceName)})${opened ? "; " + t("open to more people") : ""}`);
    return { text, byHand: from?.source === "manual", artifact: { slug, title, workspace: tenantName, changed: !samePolicy(before, after), openToMore: opened,
      before: { audience: ourWord(before.audience), comments: before.comments, source: from?.source ?? null, sourceName: from?.sourceName ?? null },
      after: { audience: ourWord(after.audience), comments: after.comments, source, sourceName } } };
  });
  const artifacts = rows.map(row => row.artifact), byHand = rows.filter(row => row.byHand), others = rows.filter(row => !row.byHand);
  const changing = artifacts.filter(row => row.changed).length, openToMore = artifacts.filter(row => row.openToMore).length;
  const group = (head: string, part: typeof rows) => part.length ? [t(head, { n: part.length }), ...part.map(row => row.text)] : [];
  return {
    details: { artifacts, changing, openToMore, setByHand: byHand.map(row => row.artifact.slug), unchanged: preview.unchanged, notIncluded: preview.excluded },
    lines: [t("Artifacts whose access or comments change: {n}. Open to more people than before: {more}.", { n: changing, more: openToMore }),
      ...group("Set by hand before, which this replaces ({n}):", byHand), ...group(byHand.length ? "The others ({n}):" : "Artifacts ({n}):", others),
      ...preview.unchanged ? [t("Staying as they are: {n}", { n: preview.unchanged })] : [],
      ...preview.excluded ? [t("Not included, for example because they belong to other people: {n}", { n: preview.excluded })] : [],
      ...openToMore ? [t("Signed-in people who can open an artifact can usually edit it too; reslope access SLUG --viewers view changes that.")] : []],
  };
}

interface Tools { say: (lines: string[]) => void; save: Save; look: (command: string) => { next: string; doubt: () => string } }
export const linkStops = () => t("Its link stops working for good. Sharing it again makes a new one.");
export const linksStay = () => t("Independent links (access links) and people with access of their own stay as they are.");

export function sharingTools({ next }: Session, { save, look }: Tools) {
  /** Sends a confirmed change. After a lost answer, `done` reads whether everything is as asked. */
  async function settle(send: () => Promise<SharingPreview>, done: () => Promise<boolean>, command: string, refused = "Nothing was changed. The sharing, the folder or one of the artifacts changed meanwhile, so look again.") {
    try { await save(async () => { const saved = await send(); return saved.applied === true ? saved : undefined; }, look(command)); }
    catch (error) {
      // Only without a clear answer, save has made its own error.
      if (error instanceof CliError) { if (!await done().catch(() => false)) throw error; }
      else if (answer(error)?.status !== 409) throw error;
      else throw new CliError(refused, EXIT.changed, { cause: error, next: command });
    }
  }
  async function settings(c: ReslopeClient, target: string) {
    const id = target === "all" ? null : target;
    return c.sharingScope(id).catch(error => {
      if (id === null || answer(error)?.status !== 404) throw error;
      throw new CliError(t("You have no folder with the ID {id}.", { id }), EXIT.failed, { cause: error, code: "not_found", next: next("folders list") });
    });
  }
  return { settle, settings };
}

export function sharingCommands(session: Session, folders: Command, tools: Tools) {
  const { client, emit, next, confirmation } = session, { say } = tools, { settle, settings } = sharingTools(session, tools);
  const targetHelp = t("folder ID from folders list, or all for the whole library"), sure = t("do it without asking"), preview = t("show what would change for each artifact, and change nothing");
  const asks = t("It always shows first which artifacts change, and how. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Exit code 4: something changed meanwhile, and nothing was saved. Independent links (access links) stay as they are.");
  const name = ({ folderId, name }: ScopeSettings) => folderId === null ? t("your whole library") : t("the folder {folder}", { folder: `"${name}" (${folderId})` });
  const state = (scope: ScopeSettings, enabled: boolean, policy: FollowedPolicy) => ({ folderId: scope.folderId, folder: scope.folderId === null ? null : scope.name,
    shared: enabled, audience: enabled ? ourWord(policy.audience) : null, comments: enabled ? policy.comments : null });
  const link = (c: ReslopeClient, scope?: ScopeSettings) => scope?.enabled && scope.url ? c.absolute(scope.url) : null;
  const linkLine = (url: string) => t("Link, which shows each person what they can open: {url}", { url });

  function view(c: ReslopeClient, scope: ScopeSettings) {
    const { eligible, following, custom, folderId, excluded } = scope, inFolders = folderId === null ? scope.folders : scope.folders - following;
    return { ...state(scope, scope.enabled, scope.policy), link: link(c, scope), artifacts: eligible, following, setByHand: custom, followingFolder: inFolders,
      followingOther: eligible - following - custom - inFolders, notIncluded: excluded };
  }
  folders.command("sharing").description(t("Show whether a folder or the whole library is shared, with whom, its link, and how many artifacts follow it")).argument("<target>", targetHelp)
    .action(async (target: string) => {
      const c = client(), scope = await settings(c, target), shown = view(c, scope);
      emit(shown, () => say([t(scope.enabled ? "Shared: {name}" : "Not shared: {name}", { name: name(scope) }),
        ...scope.enabled ? [t("Who can open what follows it: {policy}", { policy: policyText(scope.policy) })] : [], ...shown.link ? [linkLine(shown.link)] : [],
        t("Artifacts: {n}", { n: shown.artifacts }), t("  follow it: {n}", { n: shown.following }), t("  set by hand: {n}", { n: shown.setByHand }),
        ...shown.followingFolder ? [t("  follow a folder: {n}", { n: shown.followingFolder })] : [],
        t(scope.folderId === null ? "  follow your sharing defaults: {n}" : "  follow your whole library or your sharing defaults: {n}", { n: shown.followingOther }),
        ...shown.notIncluded ? [t("Never included, for example because they belong to other people: {n}", { n: shown.notIncluded })] : []]));
    });

  interface Flags { audience?: Audience; comments?: "on" | "off"; dryRun?: true; yes?: true }
  /** Without a policy it stops the sharing. */
  async function change(c: ReslopeClient, target: string, before: ScopeSettings, policy: FollowedPolicy | undefined, { dryRun }: Flags, confirm: (question: string[]) => Promise<void>) {
    const enabled = policy !== undefined, send = (confirmation?: string) => c.changeSharingScope(before.folderId, { enabled, policy, confirmation }), found = await send();
    const { lines, details } = await impact(c, found), command = next("folders sharing", target);
    const title = t(!policy ? "Stop sharing {name}" : before.enabled ? "Change the sharing of {name}: {policy}" : "Share {name}: {policy}", { name: name(before), policy: policy ? policyText(policy) : "" });
    const effects = [...!policy ? [linkStops()] : [t(before.folderId === null ? "New artifacts follow it too, unless they are in a shared folder." : "New artifacts that you put into the folder follow it too.")], linksStay()];
    let after: ScopeSettings | undefined = before;
    if (!dryRun) {
      await confirm([title + "?", ...lines, ...effects]);
      await settle(() => send(found.confirmation), async () => { const now = await settings(c, target); return now.enabled === enabled && (!policy || samePolicy(now.policy, policy)); }, command);
      after = policy && await settings(c, target).catch(() => undefined);
    }
    const url = policy ? link(c, after) : null, unread = policy && !dryRun && !url ? t("The sharing is saved, but its link could not be read: {command}", { command }) : undefined;
    emit({ ...state(before, enabled, policy ?? before.policy), link: url, changed: true, dryRun, before: { ...state(before, before.enabled, before.policy), link: link(c, before) }, ...details, effects, notChecked: unread },
      () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], title, ...lines, ...effects, ...url ? [linkLine(url)] : [], ...unread ? [unread] : []]));
  }
  folders.command("share").description(t("Share a folder or the whole library with one link, or change who can open it. What is in it follows, also what you add later")).argument("<target>", targetHelp)
    .addOption(new Option("--audience <who>", t("who can open what is in it; needed to start sharing")).choices(audiences))
    .addOption(new Option("--comments <state>", t("whether readers may comment; left out, it stays as it was, and is on at first")).choices(["on", "off"]))
    .option("--dry-run", preview).option("--yes", sure)
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp() + "\n\n" + t("Starting to share also replaces access that you set by hand, for example private. Later changes leave alone what you set by hand since. A shared folder counts before the shared library.") + " " + asks)
    .action(async (target: string, flags: Flags) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), before = await settings(c, target);
      if (!before.enabled && !flags.audience) usage(t("This is not shared now, so say with whom: --audience {audiences}", { audiences: audiences.join(", ") }));
      const policy = { audience: flags.audience ? serverWord(flags.audience) : before.policy.audience, comments: flags.comments ? flags.comments === "on" : before.policy.comments };
      if (policy.audience === "tenant" && !before.canSelectOrganization) usage("Your account is in no workspace of an organization, so team is not possible. Choose another --audience, for example login for every signed-in person");
      if (before.enabled && samePolicy(before.policy, policy)) return emit({ ...view(c, before), changed: false }, ({ link }) =>
        say([t("Nothing changed. Shared already: {name}, {policy}", { name: name(before), policy: policyText(policy) }), ...link ? [linkLine(link)] : []]));
      await change(c, target, before, policy, flags, confirm);
    });
  folders.command("unshare").description(t("Stop sharing a folder or the whole library. Its link never works again")).argument("<target>", targetHelp)
    .option("--dry-run", preview).option("--yes", sure)
    .addHelpText("after", t("What followed it then follows its shared folder, your shared library or your sharing defaults. That can be more open than before, and is not always private.") + " " + asks)
    .action(async (target: string, flags: Flags) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), before = await settings(c, target);
      if (!before.enabled) return emit({ ...view(c, before), changed: false }, () => say([t("Nothing changed. Not shared: {name}", { name: name(before) })]));
      await change(c, target, before, undefined, flags, confirm);
    });
}
