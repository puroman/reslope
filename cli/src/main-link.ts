/** The main link of one artifact: `reslope access passcode`, `follow`, `stop` and `explain`, and `access set --audience passcode`. All but `explain` also for `admin artifacts access`. */
import { access as reachable, constants, lstat } from "node:fs/promises";
import { dirname, sep } from "node:path";
import type { Command } from "commander";
import type { Administered } from "./admin-access.js";
import { reads } from "./arguments.js";
import { audienceText, opensFurther, ourWord } from "./audience.js";
import type { Session } from "./cli.js";
import type { MainLink, MainLinkChange, ReslopeClient } from "./client.js";
import { linksStay, policyText, samePolicy, type Tools } from "./folder-sharing.js";
import { t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { fileExists, passcodeOptions, writePasscode, type PasscodePlace } from "./share-links.js";

type Terms = Pick<MainLink, "policy" | "source" | "sourceName">;
export interface MainLinkFlags extends PasscodePlace { dryRun?: true; yes?: true }
interface Plan { action: MainLinkChange["action"]; after: Terms; head: string; effects: string[]; expectedFollow?: MainLinkChange["expectedFollow"]; details?: object }

/** The artifact can be somebody else's, so these never say "your". */
const origins: Record<string, string> = { manual: "set by hand", folder: "follows the folder {name}", all: "follows the whole library of its owner", default: "from the sharing defaults of its owner" };
export const termsText = ({ policy, source, sourceName }: Terms) => `${policyText(policy)} (${t(origins[source] ?? source, { name: `"${sourceName}"` })})`;
export const termsView = ({ policy, source, sourceName }: Terms) => ({ audience: ourWord(policy.audience), comments: policy.comments, source, sourceName });
const byHand = (policy: Terms["policy"]): Terms => ({ policy, source: "manual", sourceName: null });
export const cannotChange = "it is taken down, or your role or this sign-in does not allow changes";

/** Before anything is sent. The server makes the passcode, so the file itself can only be written after the change. */
async function checkPlace({ out, showPasscode }: PasscodePlace) {
  if (out === undefined && !showPasscode) usage("Say where the passcode goes: --out FILE, or --show-passcode to print it");
  if (out === undefined) return;
  if (!out.trim()) usage("--out needs the name of a new file");
  if (out.endsWith("/") || out.endsWith(sep)) usage(t("--out needs the name of a new file, not of a folder: {file}", { file: out }));
  if (await lstat(out).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; })) throw fileExists(out);
  await reachable(dirname(out), constants.W_OK);
}
/** Says in our own words why the server does not let me see it. */
export const refused = (slug: string) => (error: unknown): never => {
  const { status, code } = answer(error) ?? {};
  const why = status === 404 ? "it is not there, or you cannot open it" : status === 410 ? "an administrator has taken it down" : status === 403 && code !== "insufficient_scope" ? "you may not manage who can open it" : undefined;
  throw why ? new CliError(`${slug}: ${t(why)}`, undefined, { cause: error }) : error;
};

/** How a main link changes: what may be, what it means, the question, and the passcode. With `admin`, for an artifact of somebody else. */
export function mainLinks({ client, emit, next, confirmation }: Session, { say, settle }: Tools, admin?: Administered) {
  const explaining = (slug: string) => next("access explain", slug);

  async function look(c: ReslopeClient, slug: string) {
    // The server decides, and it records also what it refuses.
    if (admin) return { title: (await admin.artifact()).title, link: await admin.mainLink() };
    const link = await c.mainLink(slug).catch(refused(slug));
    const [{ title }, { permissions }] = await Promise.all([c.siteTitle(slug), c.permissions(slug)]).catch(refused(slug));
    if (!permissions.canManageSharing) throw new CliError(t("Nothing was changed. {slug}: {why}", { slug, why: t(cannotChange) }), EXIT.failed, { code: "forbidden", denied: true });
    return { link, title };
  }
  /** Writes and shows the passcode. `saved` says that a change came before it. */
  async function hand(slug: string, passcode: string, { out, showPasscode }: PasscodePlace, saved: boolean, report: (shown: object, lines: string[]) => void) {
    const failure = out === undefined ? undefined : await writePasscode(out, passcode).then(() => undefined, (error: Error) => error);
    if (failure && !saved) throw failure;
    report({ passcodeFile: out === undefined ? undefined : failure ? null : out, passcode: showPasscode && passcode },
      [...out !== undefined && !failure ? [t("The passcode is in {file}", { file: out })] : [], ...showPasscode ? [t("Passcode: {passcode}", { passcode })] : []]);
    if (!failure) return;
    const command = next("access passcode --out=passcode.txt", slug);
    throw new CliError(t("The change is saved, but the passcode could not be written: {reason}\nRead it with: {command}", { reason: failure.message, command }), EXIT.partly, { next: command });
  }

  async function change(c: ReslopeClient, slug: string, { link, title }: Awaited<ReturnType<typeof look>>, { action, after: planned, head, effects, expectedFollow, details }: Plan, flags: MainLinkFlags, confirm: (question: string[]) => Promise<void>) {
    await admin?.changeable();
    const { dryRun } = flags, opens = (to: Terms) => opensFurther(link.policy.audience, to.policy.audience), edits = link.viewerAccess?.effective === "edit" && !["private", "passcode"].includes(planned.policy.audience);
    const line = (to: Terms) => `${slug} "${title}": ${termsText(link)} -> ${termsText(to)}${opens(to) ? "; " + t("open to more people") : ""}`;
    if (link.policy.audience === "passcode" && planned.policy.audience !== "passcode") effects.unshift(t("Its passcode stops working for good. A later one is a new one."));
    if (opens(planned) && edits) effects.push(admin ? t("Signed-in people who can open it can also edit it. This changes that: {command}", { command: next("access set --viewers=view", slug) }) : t("Signed-in people who can open it can also edit it; reslope access SLUG --viewers view changes that."));
    let after = planned, passcode: string | null | undefined;
    if (!dryRun) {
      await confirm([head + "?", line(planned), ...effects]);
      const saved = await settle(() => c.changeMainLink(slug, { action, expectedRevision: link.revision, expectedFollow, ...action === "custom" && { policy: planned.policy } }), "policy", explaining(slug));
      if (!samePolicy(saved.policy, planned.policy)) effects.unshift(t("This is not what was shown before, because something changed at the same moment."));
      ({ passcode } = saved);
      after = saved;
    }
    const report = (shown: object, lines: string[]) => emit({ slug, title, changed: true, dryRun, before: termsView(link), after: termsView(after), openToMore: opens(after), ...details, effects, ...shown },
      () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], head, line(after), ...effects, ...lines]));
    if (passcode && (flags.out !== undefined || flags.showPasscode)) await hand(slug, passcode, flags, true, report);
    else report({}, []);
  }
  const unchanged = (slug: string, title: string, link: Terms, dryRun?: true) => (shown: object = {}, lines: string[] = []) =>
    emit({ slug, title, changed: false, dryRun, ...termsView(link), ...shown }, () => say([t("Nothing changed. It is so already: {line}", { line: `${slug} "${title}": ${termsText(link)}` }), ...lines]));

  /** For one artifact. The everyday `access set` needs it only for a passcode, because each artifact has its own. */
  async function set(slug: string, { audience, comments }: { audience?: string; comments?: "on" | "off" }, flags: MainLinkFlags) {
    const secret = audience === "passcode";
    if (secret) await checkPlace(flags);
    const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), found = await look(c, slug), { link, title } = found;
    const policy = { audience: audience ?? link.policy.audience, comments: comments ? comments === "on" : link.policy.comments };
    if (samePolicy(link.policy, policy)) {
      const report = unchanged(slug, title, link, flags.dryRun);
      return flags.dryRun || !secret ? report() : hand(slug, link.passcode!, flags, false, report);
    }
    // The website does not offer it then either.
    if (audience === "tenant" && !link.organization?.canSelect) usage("team is not possible: your account or the artifact is in no workspace of an organization. Choose another --audience, for example login for every signed-in person");
    await change(c, slug, found, { action: "custom", after: byHand(policy), head: t("Change the access of {slugs}: {what}", { slugs: slug, what: policyText(policy) }),
      effects: [...secret ? [t("Anyone who has the link and the passcode can open it, without an account. The passcode lets nobody edit.")] : [], linksStay()] }, flags, confirm);
  }
  return { look, hand, change, unchanged, set };
}

/** `passcode`, `follow` and `stop`. With `admin`, for an artifact of somebody else. */
export function mainLinkChanges({ client, emit, confirmation }: Session, access: Command, { say }: Tools, { look, hand, change, unchanged }: ReturnType<typeof mainLinks>, admin?: Administered) {
  const group = admin ? "admin artifacts access" : "access";
  const changeOptions = (command: Command) => command.option("--dry-run", t("show what would change, and change nothing")).option("--yes", t("do it without asking"));
  const asks = t("It always shows first what changes. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Exit code 4: something changed meanwhile, and nothing was saved.");

  passcodeOptions(changeOptions(access.command("passcode").description(t("Read the passcode of an artifact's main link, or replace it")).argument("<slug>").option("--reset", t("replace it with a new one"))))
    .addHelpText("after", t("It needs --out or --show-passcode. A new passcode ends the old one at once, also for people who have entered it already. Whoever enters a passcode can open the artifact in that browser for 12 hours. --yes and --dry-run are for --reset.") + " " + asks)
    .action(async (slug: string, { reset, ...flags }: MainLinkFlags & { reset?: true }) => {
      if (!reset && (flags.yes || flags.dryRun)) usage("--yes and --dry-run are for --reset");
      await checkPlace(flags);
      const confirm = reset && confirmation(flags.yes ?? flags.dryRun), c = client(), found = reset || admin ? await look(c, slug) : undefined, link = found?.link ?? await c.mainLink(slug).catch(refused(slug));
      // The server can still hold one from before, so the audience decides.
      if (link.policy.audience !== "passcode") throw new CliError(t("{slug} has no passcode. Its main link is for: {audience}. {group} set --audience passcode gives it one.", { slug, group, audience: audienceText(link.policy.audience) }), EXIT.failed, { code: "no_passcode" });
      if (!found || !confirm) return hand(slug, link.passcode!, flags, false, (shown, lines) => emit({ slug, ...shown }, () => say(lines)));
      await change(c, slug, found, { action: "reset-passcode", after: link, head: t("Replace the passcode of {slug}", { slug }),
        effects: [t("The old passcode stops working at once, also for people who have entered it already. They need the new one.")] }, flags, confirm);
    });

  changeOptions(access.command("follow").description(t("Let an artifact follow its shared folder, the shared library or the sharing defaults of its owner again")).argument("<slug>"))
    .addHelpText("after", t("A shared folder counts first, then the shared library, then the defaults. It gets the defaults of this moment; a later change of them does not reach it.") + " " + asks)
    .action(async (slug: string, flags: MainLinkFlags) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), found = await look(c, slug), { link, title } = found, { follow } = link;
      if (!follow) throw new CliError(t("{slug} belongs to no account, so there is nothing that it could follow.", { slug }), EXIT.failed);
      const { policy, source, sourceId } = follow;
      if (link.source === source && link.sourceId === sourceId && samePolicy(link.policy, policy)) return unchanged(slug, title, link, flags.dryRun)();
      const compares = (await (admin ?? c).features()).includes("sharing-confirmation");
      if (!compares && opensFurther(link.policy.audience, policy.audience))
        throw new CliError(t("Nothing was changed. This would open {slug} to more people ({terms}), and this server is too old to check that it does just that. Use {group} set instead.", { slug, group, terms: termsText(follow) }), EXIT.failed, { code: "server_too_old" });
      await change(c, slug, found, { action: "follow", after: follow, head: t("Follow the shared folder, the shared library or the defaults again: {slug}", { slug }), expectedFollow: compares ? { policy, source, sourceId } : undefined,
        effects: [source === "default" ? t("It gets the defaults of this moment. A later change of them does not reach it.") : t("It also follows each later change of that sharing."),
          linksStay(), ...compares ? [] : [t("This server is too old to compare. If the sharing that it follows changes at the same moment, the artifact gets the changed one.")]] }, flags, confirm);
    });

  changeOptions(access.command("stop").description(t("Stop all sharing of an artifact: close its main link, end every independent link and remove every role")).argument("<slug>"))
    .addHelpText("after", t("The links and roles do not come back. {group} follow or {group} set later opens only the main link.", { group }) + (admin ? "" : " " + t("Only the owner and the operator token can do this here.")) + " " + asks)
    .action(async (slug: string, flags: MainLinkFlags) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), found = await look(c, slug), { link, title } = found, { links, members } = link;
      if (!link.canStop) await admin?.changeable();
      if (!link.canStop) throw new CliError(t("Nothing was changed. {slug}: only its owner and administrators of its workspace or of the server can stop all sharing.", { slug }), EXIT.failed, { code: "forbidden", denied: true });
      if (link.policy.audience === "private" && !links && !members && !["folder", "all"].includes(link.source)) return unchanged(slug, title, link, flags.dryRun)();
      await change(c, slug, found, { action: "stop", after: byHand({ audience: "private", comments: false }), head: t("Stop all sharing of {slug}", { slug }), details: { linksEnded: links, rolesRemoved: members }, effects: [
        t("Independent links that stop working: {n}", { n: links }), t("People and groups that lose their role: {n}", { n: members }),
        t("These links and roles do not come back. {group} follow or {group} set later opens only the main link.", { group }),
        t("Then only the owner, administrators of its workspace and administrators of the server can open it."), t("Comments are turned off. None are deleted.")] }, flags, confirm);
    });
}

export function mainLinkCommands(session: Session, access: Command, tools: Tools) {
  const { client, context, emit, next } = session, { say } = tools, links = mainLinks(session, tools);
  mainLinkChanges(session, access, tools, links);

  /** What I may do in the discussion that this call leads to. Null if the server hides it, as it does from the operator token. */
  async function talkOf(c: ReslopeClient, slug: string, current: string) {
    try {
      // A link has its own discussion, and can be for an older version. Only the list names both.
      const scope = context().shareToken ? (await c.listComments(slug, { limit: 1 })).scope as { versionId: string; entry: { shareId?: string } } : undefined;
      return await c.commentPermissions(slug, scope?.versionId ?? current, scope?.entry.shareId);
    } catch (error) {
      if ([403, 404].includes(answer(error)?.status ?? 0)) return null;
      throw error;
    }
  }
  reads(access.command("explain")).description(t("Show what I may do with an artifact and why, and what I may do with its comments")).argument("<slug>")
    .addHelpText("after", t("It changes nothing. If you may change who can open it, it also shows the main link and the number of independent links and roles."))
    .action(async (slug: string) => {
      const c = client(false), { title, version } = await c.siteTitle(slug).catch(refused(slug)), panel = await c.sharePanel(slug).catch(refused(slug));
      const [{ permissions: can, sources }, talk] = await Promise.all([c.effective(panel.siteId), talkOf(c, slug, version.id)]).catch(refused(slug));
      const link = can.canManageSharing ? await c.mainLink(slug).catch(refused(slug)) : undefined, known = !!panel.viewerId;
      // A guest is not told who owns it. The history of an artifact is only open to its owner without a role.
      const owner = known && (panel.owner?.id === panel.viewerId || !sources.length && !!can.canReadAudit), operator = !known && !!can.canReadAudit;
      const strong = owner || operator || sources.some(({ role }) => role === "editor" || role === "admin");
      // Without an account or as a guest, a role that everyone has also lets me in, and the server does not say so.
      const { audience } = panel, { shareToken } = context(), byMain = ["public", "anyone"].includes(audience) || known && !["private", "passcode"].includes(audience);
      const roles = sources.map(({ role, subject_type: through }) => ({ role, through: through === "tenant" ? "workspace" : through === "user" ? "person" : through }));
      const why = [...owner ? [t("You own it.")] : [], ...operator ? [t("This is the operator token of the server.")] : [],
        ...roles.map(({ role, through }) => t(through === "person" ? "You have the role {role}." : through === "workspace" ? "Everyone in its workspace has the role {role}." : "Everyone has the role {role}.", { role })),
        ...owner || operator || roles.length ? [] : [byMain ? shareToken ? t("The independent link of this call or its main link lets you in.") : t("Its main link lets you in: {audience}.", { audience: audienceText(audience) })
          : shareToken ? t("The independent link of this call lets you in, or a role that the server does not name here.") : t("The server does not name the reason. It is not the main link ({audience}).", { audience: audienceText(audience) })],
        ...can.canEditContent && !strong && (byMain || shareToken || roles.length) ? [t("Signed-in people whom that link lets in may edit it.")] : [], ...strong && !can.canEditContent ? [t("Nothing can be changed now: it is taken down, or this sign-in only allows reading.")] : []];
      const may = { read: true, readSource: !!can.canReadSource, comment: talk ? talk.canCreate : null, edit: !!can.canEditContent, changeAccess: !!can.canManageSharing, managePeople: !!can.canManageGrants && panel.canManageMembers, stopSharing: !!can.canManageAdmins, delete: !!can.canDelete };
      const words: Record<keyof typeof may, string> = { read: "Read it", readSource: "Read its source files", comment: "Comment on it", edit: "Edit it", changeAccess: "Change who can open it", managePeople: "Give and remove roles", stopSharing: "Stop all sharing", delete: "Delete it" };
      const comments = talk && { read: talk.canRead, write: talk.canCreate, resolveAny: talk.canResolveAny, deleteAny: talk.canModerate };
      emit({ slug, title, may, why, owner, roles, comments, mainLink: link ? { ...termsView(link), independentLinks: link.links, roles: link.members } : { audience: ourWord(audience) } }, () => say([`${slug} "${title}"`, ...why,
        ...Object.entries(may).map(([key, allowed]) => `  ${t(words[key as keyof typeof may])}: ${t(allowed === null ? "the server does not say" : allowed ? "yes" : "no")}`),
        t(!comments ? "Comments: the server does not say." : comments.write ? "Comments: you can read and write them." : comments.read ? "Comments: you can read them, but not write any." : "Comments: you do not see them."),
        t("Main link: {terms}", { terms: link ? termsText(link) : audienceText(audience) }), ...link ? [t("Independent links: {links}. People and groups with a role: {members}. See them: {command}", { links: link.links, members: link.members, command: next("access people", slug) })] : []]));
    });
  return links.set;
}
