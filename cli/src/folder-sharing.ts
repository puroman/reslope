/** `reslope folders sharing`, `share` and `unshare`, and what every change to the sharing of a folder, of the library or by a move means. */
import { InvalidArgumentError, Option, type Command } from "commander";
import { reads } from "./arguments.js";
import { audienceHelp, audiences, audienceText, opensFurther, ourWord, serverWord, type Audience } from "./audience.js";
import type { Session } from "./cli.js";
import type { FollowedPolicy, ReslopeClient, ScopeSettings, SharingPreview } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";

/** From src/lib/application/account/sharing-summary.ts, which leaves out what is beyond it. */
export const STATES = 100;
export const samePolicy = (a: FollowedPolicy, b: FollowedPolicy) => a.audience === b.audience && a.comments === b.comments;
export const policyText = ({ audience, comments }: FollowedPolicy, workspace?: string) =>
  audienceText(audience) + (audience === "tenant" && workspace ? ` "${workspace}"` : "") + ", " + t(comments ? "comments on" : "comments off");
const origins: Record<string, string> = { manual: "set by hand", folder: "follows the folder {name}", all: "follows your whole library", default: "from your sharing defaults" };
export const originText = (source: string, name: string | null) => t(origins[source] ?? source, { name: `"${name}"` });

type States = Record<string, Pick<Awaited<ReturnType<ReslopeClient["sharingSummary"]>>["states"][string], "source" | "sourceName">>;
/** What a preview means for each artifact. It is the same for the question, for --dry-run and for the answer. `known` is what each follows now, when the preview says so. */
export async function impact(c: ReslopeClient, preview: SharingPreview, known?: States) {
  if (!preview.confirmation || !Array.isArray(preview.items)) throw new CliError("Nothing was changed. The server did not say what this would change.");
  // The preview of a folder does not say what an artifact follows now. Should that change before the confirmation, the server refuses it.
  const { items } = preview, now: States = { ...known };
  if (!known) for (let at = 0; at < items.length; at += STATES) Object.assign(now, (await c.sharingSummary(items.slice(at, at + STATES).map(({ slug }) => slug))).states);
  const rows = items.map(({ slug, title, tenantName, before, after, source, sourceName }) => {
    const from = now[slug], opened = opensFurther(before.audience, after.audience);
    const text = oneLine(`  ${slug} "${title}": ${policyText(before, tenantName)}${from ? ` (${originText(from.source, from.sourceName)})` : ""} -> ${policyText(after, tenantName)} (${
      source === "manual" ? t("follows nothing") : originText(source, sourceName)})${opened ? "; " + t("open to more people") : ""}`);
    return { text, byHand: from?.source === "manual", artifact: { slug, title, workspace: tenantName, changed: !samePolicy(before, after), openToMore: opened,
      before: { audience: ourWord(before.audience), comments: before.comments, source: from?.source ?? null, sourceName: from?.sourceName ?? null },
      after: { audience: ourWord(after.audience), comments: after.comments, source, sourceName } } };
  });
  const artifacts = rows.map(row => row.artifact), byHand = rows.filter(row => row.byHand);
  // Whoever names each artifact replaces nothing by surprise. There, the ones that open come first.
  const first = known ? rows.filter(row => row.artifact.openToMore) : byHand, others = rows.filter(row => !first.includes(row));
  const changing = artifacts.filter(row => row.changed).length, openToMore = artifacts.filter(row => row.openToMore).length;
  const group = (head: string, part: typeof rows) => part.length ? [t(head, { n: part.length }), ...part.map(row => row.text)] : [];
  return {
    details: { artifacts, changing, openToMore, setByHand: byHand.map(row => row.artifact.slug), unchanged: preview.unchanged, notIncluded: preview.excluded },
    lines: [t("Artifacts whose access or comments change: {n}. Open to more people than before: {more}.", { n: changing, more: openToMore }),
      ...group(known ? "Open to more people ({n}):" : "Set by hand before, which this replaces ({n}):", first), ...group(first.length ? "The others ({n}):" : "Artifacts ({n}):", others),
      ...preview.unchanged ? [t("Staying as they are: {n}", { n: preview.unchanged })] : [],
      ...preview.excluded ? [t("Not included, for example because they belong to other people: {n}", { n: preview.excluded })] : [],
      ...openToMore ? [t("Signed-in people who can open an artifact can usually edit it too; reslope access SLUG --viewers view changes that.")] : []],
  };
}

export interface Tools { say: (lines: string[]) => void; settle: <T extends object>(send: () => Promise<T>, need: keyof T | (keyof T)[], command: string) => Promise<T> }
export const linkStops = () => t("Its link stops working for good. Sharing it again makes a new one.");
export const linksStay = () => t("Independent links (access links) and people with access of their own stay as they are.");

export const changedMeanwhile = "Nothing was changed. The sharing, the folder or one of the artifacts changed meanwhile, so look again.";
/** Null is the whole library, and only the word itself gives it: the server would also take an empty ID for it. */
function parseTarget(value: string) {
  if (!value.trim()) throw new InvalidArgumentError(t("the folder ID is empty; for the whole library, write all"));
  return value === "all" ? null : value;
}

export function sharingCommands(session: Session, folders: Command, { say, settle }: Tools) {
  const { client, emit, next, confirmation } = session;
  const settings = (c: ReslopeClient, id: string | null) => c.sharingScope(id).catch(error => {
    if (id === null || answer(error)?.status !== 404) throw error;
    throw new CliError(t("You have no folder with the ID {id}.", { id }), EXIT.failed, { cause: error, code: "not_found", next: next("folders list") });
  });
  const targetHelp = t("folder ID from folders list, or all for the whole library"), sure = t("do it without asking"), preview = t("show what would change for each artifact, and change nothing");
  const asks = t("It always shows first which artifacts change, and how. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Exit code 4: something changed meanwhile, and nothing was saved. Independent links (access links) stay as they are.");
  const name = ({ folderId, name }: ScopeSettings) => folderId === null ? t("your whole library") : t("the folder {folder}", { folder: `"${name}" (${folderId})` });
  const state = (scope: ScopeSettings, enabled: boolean, policy: FollowedPolicy) => ({ folderId: scope.folderId, folder: scope.folderId === null ? null : scope.name,
    shared: enabled, audience: enabled ? ourWord(policy.audience) : null, comments: enabled ? policy.comments : null });
  const link = (c: ReslopeClient, scope?: ScopeSettings) => scope?.enabled && scope.url ? c.absolute(scope.url) : null;
  const linkLine = (url: string) => t("Link: {url}", { url });

  function view(c: ReslopeClient, scope: ScopeSettings) {
    const { eligible, following, custom, folderId, excluded } = scope, inFolders = folderId === null ? scope.folders : scope.folders - following;
    return { ...state(scope, scope.enabled, scope.policy), link: link(c, scope), artifacts: eligible, following, setByHand: custom, followingFolder: inFolders,
      followingOther: eligible - following - custom - inFolders, notIncluded: excluded };
  }
  reads(folders.command("sharing")).description(t("Show whether a folder or the whole library is shared, with whom, its link, and how many artifacts follow it")).argument("<target>", targetHelp, parseTarget)
    .action(async (id: string | null) => {
      const c = client(), scope = await settings(c, id), shown = view(c, scope);
      emit(shown, () => say([t(scope.enabled ? "Shared: {name}" : "Not shared: {name}", { name: name(scope) }),
        ...scope.enabled ? [t("Who can open what follows it: {policy}", { policy: policyText(scope.policy) })] : [], ...shown.link ? [linkLine(shown.link)] : [],
        t("Artifacts: {n}", { n: shown.artifacts }), t("  follow it: {n}", { n: shown.following }), t("  set by hand: {n}", { n: shown.setByHand }),
        ...shown.followingFolder ? [t("  follow a folder: {n}", { n: shown.followingFolder })] : [],
        t(scope.folderId === null ? "  follow your sharing defaults: {n}" : "  follow your whole library or your sharing defaults: {n}", { n: shown.followingOther }),
        ...shown.notIncluded ? [t("Never included, for example because they belong to other people: {n}", { n: shown.notIncluded })] : []]));
    });

  interface Flags { audience?: Audience; comments?: "on" | "off"; dryRun?: true; yes?: true }
  /** Without a policy it stops the sharing. */
  async function change(c: ReslopeClient, id: string | null, before: ScopeSettings, policy: FollowedPolicy | undefined, { dryRun }: Flags, confirm: (question: string[]) => Promise<void>) {
    const enabled = policy !== undefined, send = (confirmation?: string) => c.changeSharingScope(id, { enabled, policy, confirmation }), found = await send();
    const command = next("folders sharing", id ?? "all"), { scope } = found;
    // Somebody else started or stopped it since it was read, so this would be another change than the one that was asked for.
    if (scope?.enabled !== before.enabled || scope.revision !== before.revision) throw new CliError(changedMeanwhile, EXIT.changed, { next: command });
    const { lines, details } = await impact(c, found);
    const title = t(!policy ? "Stop sharing {name}" : before.enabled ? "Change the sharing of {name}: {policy}" : "Share {name}: {policy}", { name: name(before), policy: policy ? policyText(policy) : "" });
    const effects = [...!policy ? [linkStops()] : [
      t("The link shows each person everything in it that they can open, also artifacts that are open to more people by themselves or through a folder."),
      t(id === null ? "New artifacts follow it too, unless they are in a shared folder." : "New artifacts that you put into the folder follow it too.")], linksStay()];
    let after: ScopeSettings | undefined = before;
    if (!dryRun) {
      await confirm([title + "?", ...lines, ...effects]);
      await settle(() => send(found.confirmation), "applied", command);
      if (policy) after = await settings(c, id).then(now => samePolicy(now.policy, policy) ? now : undefined, () => undefined);
    }
    const url = policy ? link(c, after) : null, unread = policy && !dryRun && !url ? t("The sharing was saved, but its link could not be read, or somebody changed it since: {command}", { command }) : undefined;
    emit({ ...state(before, enabled, policy ?? before.policy), link: url, changed: true, dryRun, before: { ...state(before, before.enabled, before.policy), link: link(c, before) }, ...details, effects, notChecked: unread },
      () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], title, ...lines, ...effects, ...url ? [linkLine(url)] : [], ...unread ? [unread] : []]));
  }
  folders.command("share").description(t("Share a folder or the whole library with one link, or change who can open it. What is in it follows, also what you add later")).argument("<target>", targetHelp, parseTarget)
    .addOption(new Option("--audience <who>", t("who can open what is in it; needed to start sharing")).choices(audiences))
    .addOption(new Option("--comments <state>", t("whether readers may comment; left out, it stays as it was, and is on at first")).choices(["on", "off"]))
    .option("--dry-run", preview).option("--yes", sure)
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp() + "\n\n" + t("Starting to share also replaces access that you set by hand, for example private. Later changes leave alone what you set by hand since. A shared folder counts before the shared library.") + " " + asks)
    .action(async (id: string | null, flags: Flags) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), before = await settings(c, id);
      if (!before.enabled && !flags.audience) usage(t("This is not shared now, so say with whom: --audience {audiences}", { audiences: audiences.join(", ") }));
      const policy = { audience: flags.audience ? serverWord(flags.audience) : before.policy.audience, comments: flags.comments ? flags.comments === "on" : before.policy.comments };
      if (policy.audience === "tenant" && !before.canSelectOrganization) usage("Your account is in no workspace of an organization, so team is not possible. Choose another --audience, for example login for every signed-in person");
      if (before.enabled && samePolicy(before.policy, policy)) return emit({ ...view(c, before), changed: false }, ({ link }) =>
        say([t("Nothing changed. Shared already: {name}, {policy}", { name: name(before), policy: policyText(policy) }), ...link ? [linkLine(link)] : []]));
      await change(c, id, before, policy, flags, confirm);
    });
  folders.command("unshare").description(t("Stop sharing a folder or the whole library. Its link never works again")).argument("<target>", targetHelp, parseTarget)
    .option("--dry-run", preview).option("--yes", sure)
    .addHelpText("after", t("What followed it then follows its shared folder, your shared library or your sharing defaults. That can be more open than before, and is not always private. What you set by hand stays as it is.") + " " + asks)
    .action(async (id: string | null, flags: Flags) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), before = await settings(c, id);
      if (!before.enabled) return emit({ ...view(c, before), changed: false }, () => say([t("Nothing changed. Not shared: {name}", { name: name(before) })]));
      await change(c, id, before, undefined, flags, confirm);
    });
}
