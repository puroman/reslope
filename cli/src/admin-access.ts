/** `reslope admin artifacts access`: the everyday commands about who can open an artifact, for one of somebody else and with a reason that the server records. */
import { Command, InvalidArgumentError, Option } from "commander";
import { changeOptions, policyOptions } from "./access-several.js";
import { checkReason, type AdminTools } from "./admin-shared.js";
import { audienceHelp, audiences, audienceText, serverWord, type Audience } from "./audience.js";
import type { Session } from "./cli.js";
import { NotSent, type AdminAccount, type AdminArtifact, type MainLink, type ReslopeClient, type ViewerAccess } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { linkCommands } from "./links.js";
import { mainLinkChanges, mainLinks, termsText, termsView, type MainLinkFlags } from "./main-link.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { cells, givingRoles, holder, ourRole, person, refuse, whoText, whoView, type Who } from "./people-roles.js";
import { linkLine, linkView, passcodeOptions } from "./share-links.js";

/** What the everyday code asks here instead of at everyday addresses. It comes from the two lists, which leave no record, or for whoever may not read those with the main link. */
export interface Administered {
  artifact(): Promise<NonNullable<MainLink["artifact"]> & { ownerName?: string | null }>;
  /** Asked once, because each look is recorded. */
  mainLink(): Promise<MainLink>;
  /** The one member of its workspace with this address or ID. */
  member(word: string): Promise<Who>;
  /** What the server can do. Asked without the reason. */
  features(): Promise<string[]>;
  /** Stops before a change, or its preview, that the server would refuse because the artifact is taken down. */
  changeable(): Promise<void>;
  /** Why nobody can get or lose a role. */
  noRoles(): Promise<CliError>;
}
/** The server takes no longer one here, and it would record the attempt. */
const panelCursor = (value: string) => {
  if (/^\d{1,6}$/.test(value)) return value;
  throw new InvalidArgumentError(t("cursor must be the nextCursor of a page"));
};
interface Lookup { open: (c: ReslopeClient, slug: string) => Promise<AdminArtifact>; account: (c: ReslopeClient, person: string) => Promise<AdminAccount> }
type Work = (...args: any[]) => void | Promise<void>;

/** Each command below it needs a reason and runs through `run`, so the everyday code can add its commands here as they are. */
class Reasoned extends Command {
  constructor(name: string | undefined, private readonly run: (work: Work, args: unknown[]) => Promise<void>) { super(name); }
  override createCommand(name?: string) { return new Reasoned(name, this.run); }
  override action(work: Work) {
    this.requiredOption("--reason <text>", t("why; the artifact's owner and the administrators see it"), checkReason).addHelpText("after", recorded());
    return super.action((...args) => this.run(work, args));
  }
}
const recorded = () => t("The server records each request about an artifact that is there, with the reason and before it answers. That includes one that only looks or that it then refuses, so --dry-run is recorded too. The artifact's owner sees that an administrator looked or changed something, and the reason, but not who it was.");
/** The everyday follow-up as one that works here. Nobody's reason is repeated. */
const followUp = (command: string) => !command.startsWith("access ") ? command
  : "admin artifacts " + command.replace(/^access (explain|people)\b/, "access show") + " --reason=REASON";

export function sharingOfAnybody(artifacts: Command, everyday: Session, { asAdmin }: AdminTools, { open, account }: Lookup) {
  const { make, base, err } = everyday;
  let current: { c: ReslopeClient; own: ReslopeClient; slug: string; row?: ReturnType<Administered["artifact"]>; link?: Promise<MainLink>; ready?: Promise<string[]>; server?: Promise<boolean> };
  const session: Session = { ...everyday, client: () => current.c, next: (command, ...words) => everyday.next(followUp(command), ...words), repair: (command, ...words) => everyday.repair(followUp(command), ...words) };
  const { emit, io, next, confirmation, json } = session, { say, settle } = tools(session);
  // Asked without a token, and before the reason leaves this computer.
  const ready = () => current.ready ??= make(base(), null).features().catch(error => { throw new NotSent(t("Nothing was sent, because the server did not say what it can do: {reason}", { reason: describe(error).message })); }).then(features => {
    if (!features.includes("admin-sharing")) throw new CliError(t("{base} does not let administrators change from the command line who can open an artifact: its version is too old, or its rules do not allow it.", { base: base() }), EXIT.failed, { code: "not_supported" });
    return features;
  });
  /** Whether this sign-in may read the two lists. The server says so itself, for the power and the role of this moment. An older one serves nobody else here. */
  const server = () => current.server ??= ready().then(features => !features.includes("workspace-admin-sharing") || current.own.me().then(({ operator, isAdmin }) => !!(operator || isAdmin)));
  const mainLink = () => current.link ??= current.c.mainLink(current.slug);
  const artifact: Administered["artifact"] = () => current.row ??= server().then(yes => yes ? open(current.c, current.slug) : mainLink().then(link => {
    if (link.artifact) return link.artifact;
    throw new CliError(t("{base} does not say which artifact this is, so nothing was changed: its version is too old.", { base: base() }), EXIT.failed, { code: "not_supported" });
  }, error => {
    throw answer(error)?.status !== 404 ? error : new CliError([describe(error).message, t("There is no such artifact that you administer, it is deleted, or its workspace is disabled.")].join("\n"), EXIT.failed, { cause: error, code: "not_found", denied: false, next: null });
  }));

  async function takenDown(cause?: unknown) {
    const { slug } = current, command = await server() ? next("admin artifacts restore", slug) : null;
    return new CliError(t("An administrator has taken {slug} down. Until that ends, only the operator token of the server can change who can open it, or see who has a role.", { slug }) + " " + (command ? t("To end it: {command}", { command }) : t("Only an administrator of the server can end it.")),
      EXIT.failed, { cause, code: "taken_down", denied: false, next: command });
  }
  const admin: Administered = {
    artifact, mainLink, features: ready,
    async member(word) {
      if (!await server()) {
        // The server checks an ID itself. An address it finds as in the share panel of the website.
        if (!word.includes("@")) return { ...person({ id: word, name: null, email: null }), unchecked: true };
        const { members } = await current.c.shareMembers(current.slug, word), found = members.filter(row => row.person.email?.toLowerCase() === word.toLowerCase());
        // The server gives ten at most and does not say that there are more. Two accounts can have one address.
        if (found.length > 1 || found.length && members.length >= 10) throw new CliError(t("Nothing was changed. More than one account can have the address {person}. Name the member by the user ID.", { person: word }), EXIT.usage, { code: "several_accounts" });
        return found.length === 1 ? person(found[0].person) : refuse(current.slug, t("{person} could not be found for this sign-in. The server finds only confirmed addresses, and only in workspaces that you belong to. Name a member by the user ID. For anybody outside the workspace, make an independent link: {command}", { person: word, command: next("access links create --to=EMAIL", current.slug) }), "not_found");
      }
      const [{ id, email, emailVerified, displayName: name, memberships, disabledAt }, { tenantId }] = await Promise.all([account(current.c, word), artifact()]);
      if (disabledAt !== null || !memberships.some(row => row.id === tenantId)) refuse(current.slug, t("{person} is no active member of its workspace, and only its members can get a role. For anybody else, make an independent link: {command}", { person: word, command: next("access links create --to=EMAIL", current.slug) }), "not_a_member");
      // Whoever signs in can claim an address until it is confirmed.
      if (word.includes("@") && !emailVerified) refuse(current.slug, t("the account that gives {word} as its address has not confirmed it, so it can be somebody else. If you are sure, name it by its ID: {id}", { word, id }), "address_not_verified");
      return person({ id, name, email: emailVerified ? email : null });
    },
    async changeable() {
      if ((await artifact()).takenDownAt !== null && !(await server() && (await current.c.sharePanel(current.slug)).canManageSharing)) throw await takenDown();
    },
    async noRoles() {
      const { slug } = current, { ownerId, takenDownAt } = await artifact(), command = await server() ? next("admin artifacts set-owner", slug, "PERSON") : null;
      if (ownerId !== null) return takenDownAt === null ? new CliError(t("Nothing was changed. {slug}: {why}", { slug, why: t("the server does not let you change roles on it.") }), EXIT.failed, { code: "forbidden" }) : takenDown();
      return new CliError(command ? t("Nothing was changed. {slug} has no owner, and only an artifact with an owner has roles. Give it one first: {command}", { slug, command })
        : t("Nothing was changed. {slug} has no owner, and only an artifact with an owner has roles. An administrator of the server can give it one. Its main link and its independent links work without one.", { slug }), EXIT.failed, { code: "no_owner", next: command });
    },
  };

  /** What a refusal means here. The everyday code leaves it as it is, or speaks of "you". */
  async function explained(error: unknown) {
    const { status, code } = answer(error) ?? {}, { slug } = current, look = next("access show", slug);
    if (error instanceof CliError && error.exitCode !== undefined || code === "insufficient_scope" || code === "role_required") return error;
    if (status === 409) return new CliError("", undefined, { cause: error, next: look });
    if (status !== 403 && status !== 404) return error;
    // This also says so when there is no such artifact, or when it is deleted. Any other failure must not hide the first one.
    const row = await artifact().catch(other => { throw other instanceof CliError && other.exitCode !== undefined ? other : error; });
    if (row.takenDownAt !== null && status === 403) return takenDown(error);
    return status === 403 ? error : new CliError([describe(error).message, t("The artifact is there, but not what you named on it, or its workspace is disabled. See what it has: {command}", { command: look })].join("\n"), EXIT.failed, { cause: error, code: "not_found", denied: false, next: look });
  }
  const access = new Reasoned("access", (work, args) => asAdmin(async c => {
    const slug = String(args[0]).trim(), { reason, ...flags } = args.at(-2) as { reason: string; dryRun?: true };
    if (/^\.*$/.test(slug)) usage("Name the artifact by its slug");
    current = { c: c.administering(slug, reason, ready), own: c, slug };
    try { await work(slug, ...args.slice(1, -2), flags); } catch (error) { throw await explained(error); }
    if (flags.dryRun) err("The server has recorded this look with your reason, and the artifact's owner, if it has one, sees both. It can still refuse the change, for example when the owner is a guest.");
  }, "artifacts")).copyInheritedSettings(artifacts).description(t("See and change who can open anybody's artifact, for a reason that the server records. An administrator of a workspace can do it for the artifacts in it, after reslope login --allow artifacts"));
  artifacts.addCommand(access);

  const links = mainLinks(session, { say, settle }, admin), { look, set } = links;
  access.command("show").description(t("Show who can open an artifact: its main link, the people with a role, and its independent links without their secret addresses")).argument("<slug>")
    .option("--cursor <cursor>", t("only the next people with a role: the nextCursor of the page before"), panelCursor)
    .action(async (slug: string, { cursor }: { cursor?: string }) => {
      const { c } = current, { title, ownerId, ownerName = null, takenDownAt } = await artifact(), panel = c.sharePanel(slug, cursor);
      const [{ owner: named, bindings, bindingCount, nextCursor, canManageMembers }, link, shares] = await Promise.all([panel, ...cursor === undefined ? [mainLink(), c.listShares(slug).then(({ shares }) => shares)] as const : [undefined, undefined] as const]);
      // While it is taken down, the server answers as if there were neither an owner nor roles. That can begin after the first look.
      const hidden = ownerId !== null && (!named || takenDownAt !== null && !canManageMembers), owner = hidden ? { id: ownerId, name: ownerName, email: null } : named;
      const unseen = () => takenDownAt !== null ? takenDown() : new CliError("The server did not say who has a role. The artifact may have been taken down meanwhile, so look again.", EXIT.changed);
      if (hidden && cursor !== undefined) throw await unseen();
      const rows = bindings.map(row => ({ who: holder(row), role: ourRole(row.roleId) })), hasPasscode = link?.policy.audience === "passcode", viewers = link?.viewerAccess;
      emit({ slug, title, owner: owner && whoView(person(owner)), ...link && { mainLink: { ...termsView(link), hasPasscode, viewers: viewers && { choice: viewers.choice, effective: viewers.effective } } },
        ...takenDownAt !== null && { takenDown: true }, roles: hidden ? null : rows.map(({ who, role }) => ({ ...whoView(who), role })), roleCount: hidden ? null : bindingCount, nextCursor, ...shares && { links: shares.map(linkView) } }, () => [cells(`${slug} "${title}"`), cells("owner", owner ? whoText(person(owner)) : t("nobody")),
        ...link ? [t("Main link: {terms}", { terms: oneLine(termsText(link)) }), ...hasPasscode ? [t("It has a passcode.")] : [], ...viewers ? [t(viewers.effective === "edit" ? "Signed-in people whom the main link lets in can edit it." : "Signed-in people whom the main link lets in can only view it.")] : []] : [],
        ...rows.map(({ who, role }) => cells(role, whoText(who))), ...rows.length ? [] : [hidden ? t("Not shown: who has a role.") : bindingCount ? t("Nobody is on this page. Roles in all: {n}.", { n: bindingCount }) : t("Nobody else has a role.")], ...shares ? shares.length ? shares.map(linkLine) : [t("No independent links.")] : []].forEach(line => io.out(line)));
      if (hidden) err((await unseen()).message);
      if (nextCursor) err(t("More people have a role ({n} in all): {command}", { n: bindingCount, command: next(`access show --cursor=${nextCursor}${json() ? " --json" : ""}`, slug) }));
    });

  /** Not together with the audience: the server saves the two one after the other. */
  async function setViewers(slug: string, viewers: ViewerAccess, { dryRun, yes }: MainLinkFlags) {
    const confirm = confirmation(yes ?? dryRun), { c } = current, { link, title } = await look(c, slug), { choice = null, effective: before = null } = link.viewerAccess ?? {};
    if (choice === viewers) return emit({ slug, title, changed: false, dryRun, viewers: { choice, effective: before } }, () => say([t("Nothing changed. It is so already: {line}", { line: `${slug} "${title}": ${viewers}` })]));
    await admin.changeable();
    const head = t("Change what signed-in people whom the main link lets in may do"), line = (after: string) => `${slug} "${title}": ${before} -> ${after}`, planned = viewers === "inherit" ? t("the default of its workspace or the server") : viewers;
    const effects = [t("The main link is for: {audience}.", { audience: audienceText(link.policy.audience) }), ...viewers === "inherit" ? [t("That default can let them edit.")] : []];
    if (!dryRun) await confirm([head + "?", line(planned), ...effects]);
    const saved = dryRun ? undefined : (await settle(() => c.setViewerAccess(slug, viewers, undefined, link.revision), "viewerAccess", next("access show", slug))).viewerAccess!;
    emit({ slug, title, changed: true, dryRun, before: { choice, effective: before }, after: { choice: viewers, effective: saved?.effective ?? (viewers === "inherit" ? null : viewers) }, effects }, () =>
      say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], head, line(saved?.effective ?? planned), ...effects]));
  }
  passcodeOptions(changeOptions(policyOptions(access.command("set").description(t("Change who can open an artifact through its main link")).argument("<slug>"), [...audiences, "passcode"])))
    .addOption(new Option("--viewers <choice>", t("whether signed-in people whom the main link lets in may edit; on its own")).choices(["edit", "view", "inherit"]).conflicts(["audience", "comments", "out", "showPasscode"]))
    .addHelpText("after", "\n" + t("Audiences:") + "\n" + audienceHelp({ private: "only its owner, and people who have access of their own" }) + "\n  passcode  " + t("anyone who has the link and the passcode; with --out or --show-passcode, which also read the one it has") + "\n\n" + t("It always shows first what changes. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Exit code 4: something changed meanwhile, and nothing was saved. Roles and independent links stay as they are.") + "\n")
    .action(async (slug: string, { audience, comments, viewers, ...flags }: MainLinkFlags & { audience?: Audience | "passcode"; comments?: "on" | "off"; viewers?: ViewerAccess }) => {
      if (viewers) return setViewers(slug, viewers, flags);
      if (!audience && !comments) usage("Give at least one of --audience, --comments and --viewers");
      if (audience !== "passcode" && (flags.out !== undefined || flags.showPasscode)) usage("--out and --show-passcode are for --audience passcode");
      await set(slug, { audience: audience === "passcode" ? audience : audience && serverWord(audience), comments }, flags);
    });
  mainLinkChanges(session, access, { say, settle }, links, admin);
  givingRoles(session, access, admin);
  linkCommands(session, access, admin);
}
