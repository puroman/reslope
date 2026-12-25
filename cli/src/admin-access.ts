/** `reslope admin artifacts access`: the everyday commands about who can open an artifact, for one of somebody else and with a reason that the server records. */
import { Command, InvalidArgumentError, Option } from "commander";
import { changeOptions, policyOptions } from "./access-several.js";
import { checkReason, type AdminTools } from "./admin-shared.js";
import { audienceHelp, audiences, audienceText, serverWord, type Audience } from "./audience.js";
import type { Session } from "./cli.js";
import { NotSent, type AdminAccount, type AdminArtifact, type ReslopeClient, type ViewerAccess } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { linkCommands } from "./links.js";
import { mainLinks, termsText, termsView, titled, type MainLinkFlags } from "./main-link.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { cells, givingRoles, holder, ourRole, person, refuse, whoText, whoView, type Who } from "./people-roles.js";
import { linkLine, linkView, passcodeOptions } from "./share-links.js";

/**
 * What the everyday code asks here instead of at everyday addresses. For an administrator of the server it comes from the two lists,
 * which leave no record. An administrator of a workspace may not read those, so it comes from the answers about sharing.
 */
export interface Administered {
  /** Null for an administrator of a workspace, whom the server does not tell it. */
  title(): Promise<string | null>;
  workspaceId(): Promise<string>;
  /** The one member of its workspace with this address or ID. */
  member(word: string): Promise<Who>;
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
  : "admin artifacts " + command.replace(/^access (explain|people)\b/, "access show").replace(/^access passcode\b/, "access set --audience=passcode") + " --reason=REASON";

export function sharingOfAnybody(artifacts: Command, everyday: Session, { asAdmin }: AdminTools, { open, account }: Lookup) {
  const { make, base, err } = everyday;
  let current: { c: ReslopeClient; own: ReslopeClient; slug: string; row?: Promise<AdminArtifact>; ready?: Promise<string[]>; server?: Promise<boolean> };
  const session: Session = { ...everyday, client: () => current.c, next: (command, ...words) => everyday.next(followUp(command), ...words), repair: (command, ...words) => everyday.repair(followUp(command), ...words) };
  const { emit, io, next, confirmation, json } = session, { say, settle } = tools(session);
  const artifact = () => current.row ??= open(current.c, current.slug);
  // Asked without a token, and before the reason leaves this computer.
  const ready = () => current.ready ??= make(base(), null).features().catch(error => { throw new NotSent(t("Nothing was sent, because the server did not say what it can do: {reason}", { reason: describe(error).message })); }).then(features => {
    if (!features.includes("admin-sharing")) throw new CliError(t("{base} does not let administrators change from the command line who can open an artifact: its version is too old, or its rules do not allow it.", { base: base() }), EXIT.failed, { code: "not_supported" });
    return features;
  });
  /** Whether this sign-in may read the two lists. The server says so itself, for the power and the role of this moment. An older one serves nobody else here. */
  const server = () => current.server ??= ready().then(async features => {
    if (!features.includes("workspace-admin-sharing")) return true;
    const { operator, isAdmin } = await current.own.me();
    return !!(operator || isAdmin);
  });
  const held = (slug: string) => new CliError(t("The server does not let you change who can open {slug}, or see who has a role on it. An administrator of the server may have taken it down, or it has no owner.", { slug }), EXIT.failed, { code: "forbidden", denied: false, next: null });

  const takenDown = (slug: string, cause?: unknown) => new CliError(t("An administrator has taken {slug} down. Until that ends, only the operator token of the server can change who can open it, or see who has a role. To end it: {command}", { slug, command: next("admin artifacts restore", slug) }),
    EXIT.failed, { cause, code: "taken_down", denied: false, next: next("admin artifacts restore", slug) });
  const admin: Administered = {
    title: async () => await server() ? (await artifact()).title : null,
    async workspaceId() {
      if (await server()) return (await artifact()).tenantId;
      // The server names the workspace, and refuses the ID of any other.
      const { organization } = await current.c.mainLink(current.slug), mine = (await current.own.workspaces()).tenants.filter(row => row.role === "admin" && row.disabledAt === null && row.name === organization?.name);
      return mine.length === 1 ? mine[0].id : refuse(current.slug, t("the server does not say which of your workspaces it is in, because not exactly one that you administer has the name {name}.", { name: `"${oneLine(organization?.name ?? "?")}"` }), "workspace_unknown");
    },
    async member(word) {
      if (!await server()) {
        // As in the share panel of the website, which finds people by a confirmed address. The server checks an ID itself.
        if (!word.includes("@")) return { kind: "user", id: word, name: null, email: null };
        const found = (await current.c.shareMembers(current.slug, word)).members.filter(row => row.person.email?.toLowerCase() === word.toLowerCase());
        return found.length === 1 ? person(found[0].person) : refuse(current.slug, t("the server finds no active member of its workspace with the confirmed address {person}. Name a member without one by the user ID. For anybody else, make an independent link: {command}", { person: word, command: next("access links create --to=EMAIL", current.slug) }), "not_a_member");
      }
      const [{ id, email, emailVerified, displayName: name, memberships, disabledAt }, { tenantId }] = await Promise.all([account(current.c, word), artifact()]);
      if (disabledAt !== null || !memberships.some(row => row.id === tenantId)) refuse(current.slug, t("{person} is no active member of its workspace, and only its members can get a role. For anybody else, make an independent link: {command}", { person: word, command: next("access links create --to=EMAIL", current.slug) }), "not_a_member");
      // Whoever signs in can claim an address until it is confirmed.
      if (word.includes("@") && !emailVerified) refuse(current.slug, t("the account that gives {word} as its address has not confirmed it, so it can be somebody else. If you are sure, name it by its ID: {id}", { word, id }), "address_not_verified");
      return person({ id, name, email: emailVerified ? email : null });
    },
    async changeable() {
      if (!await server()) {
        if (!(await current.c.sharePanel(current.slug)).canManageSharing) throw held(current.slug);
      } else if ((await artifact()).takenDownAt !== null && !(await current.c.sharePanel(current.slug)).canManageSharing) throw takenDown(current.slug);
    },
    async noRoles() {
      if (!await server()) return held(current.slug);
      const { slug, ownerId, takenDownAt } = await artifact(), command = next("admin artifacts set-owner", slug, "PERSON");
      if (ownerId !== null) return takenDownAt === null ? new CliError(t("Nothing was changed. {slug}: {why}", { slug, why: t("the server does not let you change roles on it.") }), EXIT.failed, { code: "forbidden" }) : takenDown(slug);
      return new CliError(t("Nothing was changed. {slug} has no owner, and only an artifact with an owner has roles. Give it one first: {command}", { slug, command }), EXIT.failed, { code: "no_owner", next: command });
    },
  };

  /** What a refusal means here. The everyday code leaves it as it is, or speaks of "you". */
  async function explained(error: unknown) {
    const { status, code } = answer(error) ?? {}, { slug } = current, look = next("access show", slug);
    if (error instanceof CliError && error.exitCode !== undefined || code === "insufficient_scope" || code === "role_required") return error;
    if (status === 409) return new CliError("", undefined, { cause: error, next: look });
    if (status !== 403 && status !== 404) return error;
    if (!await server()) return status === 403 ? error : new CliError([describe(error).message, t("None of the workspaces that you administer has this artifact, or it is deleted, or it does not have what you named on it.")].join("\n"), EXIT.failed, { cause: error, code: "not_found", denied: false, next: null });
    // This also says so when there is no such artifact, or when it is deleted.
    if ((await artifact()).takenDownAt !== null && status === 403) return takenDown(slug, error);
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

  const { look, set } = mainLinks(session, { say, settle }, admin);
  access.command("show").description(t("Show who can open an artifact: its main link, the people with a role, and its independent links without their secret addresses")).argument("<slug>")
    .option("--cursor <cursor>", t("only the next people with a role: the nextCursor of the page before"), panelCursor)
    .action(async (slug: string, { cursor }: { cursor?: string }) => {
      const { c } = current, title = await admin.title(), { ownerId, ownerName, takenDownAt } = title === null ? { ownerId: null, ownerName: null, takenDownAt: null } : await artifact(), panel = c.sharePanel(slug, cursor);
      const [{ owner: named, bindings, bindingCount, nextCursor, canManageMembers }, link, shares] = await Promise.all([panel, ...cursor === undefined ? [c.mainLink(slug), c.listShares(slug).then(({ shares }) => shares)] as const : [undefined, undefined] as const]);
      // The server then answers as if there were neither an owner nor roles.
      const hidden = !canManageMembers && (title === null || takenDownAt !== null && ownerId !== null), owner = hidden ? ownerId && { id: ownerId, name: ownerName, email: null } : named, why = title === null ? held : takenDown;
      if (hidden && cursor !== undefined) throw why(slug);
      const rows = bindings.map(row => ({ who: holder(row), role: ourRole(row.roleId) })), hasPasscode = link?.policy.audience === "passcode", viewers = link?.viewerAccess;
      emit({ slug, title, owner: owner && whoView(person(owner)), ...link && { mainLink: { ...termsView(link), hasPasscode, viewers: viewers && { choice: viewers.choice, effective: viewers.effective } } },
        ...takenDownAt !== null && { takenDown: true }, roles: hidden ? null : rows.map(({ who, role }) => ({ ...whoView(who), role })), roleCount: hidden ? null : bindingCount, nextCursor, ...shares && { links: shares.map(linkView) } }, () => [cells(titled(slug, title)), cells("owner", owner ? whoText(person(owner)) : t(hidden ? "not shown" : "nobody")),
        ...link ? [t("Main link: {terms}", { terms: oneLine(termsText(link)) }), ...hasPasscode ? [t("It has a passcode.")] : [], ...viewers ? [t(viewers.effective === "edit" ? "Signed-in people whom the main link lets in can edit it." : "Signed-in people whom the main link lets in can only view it.")] : []] : [],
        ...rows.map(({ who, role }) => cells(role, whoText(who))), ...rows.length ? [] : [hidden ? t("Not shown: who has a role.") : bindingCount ? t("Nobody is on this page. Roles in all: {n}.", { n: bindingCount }) : t("Nobody else has a role.")], ...shares ? shares.length ? shares.map(linkLine) : [t("No independent links.")] : []].forEach(line => io.out(line)));
      if (hidden) err(why(slug).message);
      if (nextCursor) err(t("More people have a role ({n} in all): {command}", { n: bindingCount, command: next(`access show --cursor=${nextCursor}${json() ? " --json" : ""}`, slug) }));
    });

  /** Not together with the audience: the server saves the two one after the other. */
  async function setViewers(slug: string, viewers: ViewerAccess, { dryRun, yes }: MainLinkFlags) {
    const confirm = confirmation(yes ?? dryRun), { c } = current, { link, title } = await look(c, slug), { choice = null, effective: before = null } = link.viewerAccess ?? {};
    if (choice === viewers) return emit({ slug, title, changed: false, dryRun, viewers: { choice, effective: before } }, () => say([t("Nothing changed. It is so already: {line}", { line: `${titled(slug, title)}: ${viewers}` })]));
    await admin.changeable();
    const head = t("Change what signed-in people whom the main link lets in may do"), line = (after: string) => `${titled(slug, title)}: ${before} -> ${after}`, planned = viewers === "inherit" ? t("the default of its workspace or the server") : viewers;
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
  givingRoles(session, access, admin);
  linkCommands(session, access, admin);
}
