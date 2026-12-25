/** `reslope workspace`: the workspaces of a server, and who belongs to them. */
import { InvalidArgumentError, Option } from "commander";
import { checkCursor, count, flag, searchText, when, type AdminTools, type Save } from "./admin-shared.js";
import { quote, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { AdminAccount, ReslopeClient, Workspace, WorkspaceDetails } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { workspaceDefaults } from "./workspace-defaults.js";

type Role = "admin" | "member";
/** Artifacts without an owner live in the first, everybody starts in the second. The server lets nobody disable them. */
export const ANONYMOUS = "anonymous";
export const SHARED = "init";
/** The server sends at most so many artifacts and records of a workspace. A terminal shows the first few. */
const SENT = 200, SHOWN = 10;

function workspaceView({ id, slug, name, role, disabledAt, defaultUserCount, siteCount }: Workspace) {
  return { id, slug, name, role: role === "platform-admin" ? null : role, disabledAt, defaultAccountCount: defaultUserCount ?? null, artifactCount: siteCount ?? null };
}
const workspaceName = ({ id, name }: Pick<Workspace, "id" | "name">) => oneLine(`${name} (${id})`);
function workspaceLine({ id, slug, name, role, disabledAt, defaultUserCount, siteCount }: Workspace) {
  return [id, slug, name, ...role === "platform-admin" ? [] : [roleName(role)], ...siteCount === undefined ? [] : [count(siteCount, "{n} artifact", "{n} artifacts")],
    ...defaultUserCount === undefined ? [] : [count(defaultUserCount, "default of {n} account", "default of {n} accounts")],
    ...disabledAt === null ? [] : [t("disabled {date}", { date: when(disabledAt) })]].map(oneLine).join("\t");
}
/** The one workspace with this ID or slug. `list` is the command that shows them. */
function pick(rows: Workspace[], text: string, list: string) {
  const name = text.trim();
  if (!name) usage("Name the workspace by its ID or slug");
  const found = rows.filter(row => row.id === name || row.slug === name);
  if (!found.length) throw new CliError(t("You see no workspace with the ID or slug {name}. The ones you see: {list}", { name, list }), EXIT.failed, { code: "not_found", next: list });
  if (found.length > 1) throw new CliError([t("{name} is the ID of one workspace and the slug of another. Name the one you mean by the word that only it has:", { name }), ...found.map(workspaceLine)].join("\n"), EXIT.usage, { code: "several_workspaces" });
  return found[0];
}
/** The same where only the ID was possible before. So an ID stays valid when it is also the slug of another workspace. */
export const pickById = (rows: Workspace[], text: string, list: string) => rows.find(row => row.id === text.trim()) ?? pick(rows, text, list);
/** The server gives each new workspace such an ID, and nobody can choose one as a slug. An older ID can look like a slug. */
export const isWorkspaceId = (word: string) => word === SHARED || word === ANONYMOUS || word.startsWith("tenant_");
/** The one of `rows` that a word names, for lists that have IDs and no slugs. Only a word that is no ID there costs a request. */
export async function among<T extends { id: string }>(c: ReslopeClient, rows: T[], text: string, list: string) {
  const word = text.trim(), id = isWorkspaceId(word) || rows.some(row => row.id === word) ? word : pickById((await c.workspaces()).tenants, word, list).id;
  return rows.find(row => row.id === id);
}
export const roleName = (role: Role | null) => t(role === "admin" ? "administrator" : role === "member" ? "member" : "not a member");

interface Blocker { code: "default_workspace" | "owns_artifacts" | "last_administrator"; text: string }
/** Somebody in a workspace. Without a role they are not a member, and nobody has counted their artifacts. */
export interface Member {
  workspaceId: string; userId: string; email: string | null; displayName: string | null; role: Role | null; disabledAt: number | null;
  defaultWorkspace: boolean; artifactCount: number | null; removalBlockers: Blocker[];
}
const memberView = ({ workspaceId, userId, email, displayName, role, disabledAt, defaultWorkspace, artifactCount, removalBlockers }: Member) =>
  ({ workspaceId, userId, email, displayName, role, disabledAt, defaultWorkspace, artifactCount, removalBlockers });
export const memberName = ({ userId, email, displayName }: Member) => oneLine(`${email || displayName || "?"} (${userId})`);
const memberLine = ({ userId, email, displayName, role, disabledAt, defaultWorkspace, artifactCount }: Member) =>
  [userId, email || t("(no address)"), displayName || t("(no name)"), roleName(role), ...artifactCount === null ? [] : [count(artifactCount, "{n} artifact", "{n} artifacts")],
    ...defaultWorkspace ? [t("default workspace")] : [], ...disabledAt === null ? [] : [t("account disabled")]].map(oneLine).join("\t");
/** Somebody of whom only the address is known. */
type Invited = Pick<Member, "workspaceId" | "email" | "role"> & { userId: string | null };
const invitedView = (row: Invited) => ({ ...row, displayName: null, disabledAt: null, defaultWorkspace: null, artifactCount: null, removalBlockers: [] });
/** The account as somebody who is not in the workspace. */
export const outsider = ({ id, email, displayName, disabledAt, tenantId }: AdminAccount, workspaceId: string): Member =>
  ({ workspaceId, userId: id, email, displayName, role: null, disabledAt, defaultWorkspace: tenantId === workspaceId, artifactCount: null, removalBlockers: [] });

/** The server still says tenant and site in the records. A reason stays as it is. */
const word = (action: string) => action.replace(/(?<![a-z])tenant(?![a-z])/g, "workspace").replace(/(?<![a-z])site(?![a-z])/g, "artifact");
const recordView = ({ created_at, action, actor_id, target_id, reason }: WorkspaceDetails["audit"][number]) =>
  ({ createdAt: Number(created_at), action: word(action), actorUserId: actor_id, targetId: target_id, reason });
const artifactView = ({ id, slug, title, owner_id, deleted_at = null, taken_down_at }: Omit<WorkspaceDetails["sites"][number], "deleted_at"> & { deleted_at?: number | null }) =>
  ({ id, slug, title, state: deleted_at !== null ? "deleted" : taken_down_at !== null ? "taken-down" : "live", ownerId: owner_id });
const artifactLine = ({ slug, title, state, ownerId }: Pick<ReturnType<typeof artifactView>, "slug" | "title" | "state" | "ownerId">) => [slug, title, state, ownerId ?? t("without an owner")].map(oneLine).join("\t");

/** What the server does: `decideRead` in src/lib/access, `creationTenant` and `changeTenantMember` in src/lib/rbac-access.ts. */
export const disabled = ({ defaultUserCount }: Pick<Workspace, "defaultUserCount">) => [
  t("Nobody can open its artifacts any more, not even their owners and administrators. Their links stop working too."),
  t("Nobody can publish into it."),
  ...defaultUserCount ? [count(defaultUserCount, "It is the default workspace of {n} account: this person can publish only when they name another workspace they are in, or get another default.",
    "It is the default workspace of {n} accounts: these people can publish only when they name another workspace they are in, or get another default.")] : [],
  t("Its members and their roles cannot be changed while it is disabled."),
  t("This deletes nothing, and enabling the workspace ends it."),
];
export const enabled = () => [
  t("Its artifacts and links open again for everybody whom their access allows."),
  t("Its members have the roles they had, and can publish into it again."),
];
export const permanent = () => t("The slug and the ID of a workspace can never be changed, only its name.");
export const administers = () => t("As an administrator they can rename the workspace, manage its members and settings, and for a reason that is recorded change who can open the artifacts of others in it, also private ones, but not deleted ones or those that are taken down.");
/** `person` is its first administrator. */
export const founded = (person: string) => [permanent(), t("{person} is its first administrator and member.", { person }), administers(), t("Nobody's default workspace changes.")];
export const joins = (role: Role) => [
  t("They get the access of a member: what is shared with the workspace opens for them, and they can choose it when they publish."),
  ...role === "admin" ? [administers()] : [],
];
const loses = () => t("They lose the rights of an administrator: to manage the workspace, its members and the artifacts of others in it.");
export const demoted = () => [
  loses(),
  t("They stay a member. Their own artifacts, and roles they have on single artifacts, stay as they are."),
];
/** What `role` loses with the membership. */
export const removed = ({ role }: Pick<Member, "role">) => [
  t("They lose the access of a member: to open what is shared with the workspace, and to publish into it."),
  ...role === "admin" ? [loses()] : [],
  t("Roles given to this person on single artifacts of this workspace are removed for good. What comes with membership comes back when they are added again."),
  t("What is open to people outside the workspace, for example by a link, stays open to them."),
];

const checkName = (value: string) => {
  const name = value.trim();
  if (name && name.length <= 100) return name;
  throw new InvalidArgumentError(t("give a name of 1 to 100 characters"));
};
const refuse = (message: string, code: string, exit: number = EXIT.failed): never => { throw new CliError(message, exit, { code }); };

/** Somebody to add or change, and the role that is asked for. With an address the server adds. If `exact`, it gets the user ID too and takes nobody else, otherwise it takes whoever has the address then. Everything else goes by user ID. */
interface RoleChange { before: Member; role: Role | null; adding?: { email: string; known: Member[]; exact: boolean } }
type Target = Pick<Workspace, "id" | "name">;
/** Reads and changes of one workspace, without a report. `admin apply` uses them too. */
export function workspaceSteps({ next, repair }: Session, save: Save, search: (c: ReslopeClient, q: string) => Promise<AdminAccount[]>) {
  /** Everybody in the workspace, with what the server would say to their removal. */
  async function membersOf(c: ReslopeClient, { id }: Pick<Workspace, "id">): Promise<Member[]> {
    const { members } = await c.members(id), active = members.filter(row => row.role === "admin" && row.disabled_at === null);
    return members.map(row => {
      const { user_id: userId, role, email, display_name: displayName, disabled_at: disabledAt } = row, artifactCount = Number(row.site_count), defaultWorkspace = !!row.is_default;
      const removalBlockers: Blocker[] = [
        ...defaultWorkspace ? [{ code: "default_workspace" as const, text: t("It is their default workspace. Give them another one first: {command}", { command: repair("admin users set-workspace", userId, "WORKSPACE_ID").line }) }] : [],
        ...artifactCount ? [{ code: "owns_artifacts" as const, text: count(artifactCount, "They own {n} artifact in it. Another member has to own it first, or it has to be deleted.", "They own {n} artifacts in it. Another member has to own them first, or they have to be deleted.")
          + " " + t("No command transfers an artifact yet. This lists all they own; those with workspaceId {id} are in this workspace: {command}", { id, command: next(`admin artifacts list --owner ${quote(userId)} --json`) }) }] : [],
        ...active.length === 1 && active[0] === row ? [{ code: "last_administrator" as const, text: t("They are its only active administrator. Make another member one first: {command}", { command: repair("workspace members set --role admin", id, "PERSON").line }) }] : [],
      ];
      return { workspaceId: id, userId, email, displayName, role, disabledAt, defaultWorkspace, artifactCount, removalBlockers };
    });
  }
  const accountClosed = (member: Member) => t("The account {person} is disabled, so it cannot get a role. Enable it first: {command}", { person: memberName(member), command: repair("admin users enable", member.userId).line });

  /** The server wants an address, without the spaces around it. If it takes no user ID with it, it adds the oldest of several accounts that have verified it. */
  const usable = ({ email, emailVerified }: AdminAccount) => emailVerified && email === email?.trim() ? email : null;
  const holders = (rows: AdminAccount[], email: string) => rows.filter(other => other.emailVerified && other.email?.toLowerCase() === email.toLowerCase()).map(({ id }) => id);
  /** Why the server could not add this account by its address, seen from all accounts that have it. */
  function unaddable(found: AdminAccount, rows: AdminAccount[], exact: boolean, workspaceId?: string) {
    const email = usable(found), ids = email && !exact ? holders(rows, email) : [];
    if (email && ids.length < 2) return;
    const instead = workspaceId === undefined ? "" : " " + t("This adds them too, but also makes it their default workspace: {command}", { command: repair("admin users set-workspace", found.id, workspaceId).line });
    return { code: email ? "several_accounts" : "address_not_verified", text: (email ? t("{count} accounts have the verified address {email}: {ids}. The server adds by address, so nobody can say here which of them it takes.", { count: ids.length, email, ids: ids.join(", ") })
      : t("{person} has no verified address that the server can find, and it adds by address.", { person: memberName(outsider(found, "")) })) + instead };
  }
  const moved = (member: Member, email: string, cause?: unknown) => new CliError(t("{person} was not added to this workspace: {email} is not their address any more.", { email, person: memberName(member) }), EXIT.changed, { cause, code: "conflict", denied: false });
  /** The address by which the server adds exactly this account. It is looked up just before, unless the server compares it with the user ID itself. */
  async function addressOf(c: ReslopeClient, found: AdminAccount, workspaceId: string, exact: boolean) {
    const email = usable(found), rows = email && !exact ? await search(c, searchText(email)) : [];
    if (email && !exact && !holders(rows, email).includes(found.id)) throw moved(outsider(found, workspaceId), email);
    const problem = unaddable(found, rows, exact, workspaceId);
    if (problem) refuse(problem.text, problem.code);
    return email!;
  }

  /** Sends the change and reads the members afterwards: the server answers only "ok". Without `now` they could not be read. */
  async function sendMember(c: ReslopeClient, row: Target, { before, role, adding }: RoleChange): Promise<{ now?: Member; changed: boolean }> {
    const read = () => membersOf(c, row).catch(() => undefined), after = (rows: Member[]) => rows.find(({ userId }) => userId === before.userId) ?? { ...before, role: null, artifactCount: null, removalBlockers: [] };
    const person = memberName(before), look = t("Look before you decide what to do: {command}", { command: next("workspace members list", row.id) });
    const doubt = () => t(role === null ? "{person} may have been removed from {workspace}." : "{person} may be {role} in {workspace} now.", { person, workspace: workspaceName(row), role: roleName(role) }) + " " + look;
    try { await save(() => c.changeMember(row.id, adding ? { email: adding.email, ...adding.exact && { userId: before.userId } } : { userId: before.userId }, role), { need: ["ok"], doubt }); }
    catch (error) {
      // The server also refuses what is already so, when somebody else was faster.
      const rows = [403, 404, 409].includes(answer(error)?.status ?? 0) ? await read() : undefined;
      if (!rows || after(rows).role !== role) throw adding?.exact && answer(error)?.code === "user_not_found" ? moved(before, adding.email, error) : error;
      return { now: after(rows), changed: false };
    }
    const rows = await read(), guessed = adding?.exact ? undefined : adding;
    if (!rows && guessed) throw new CliError(t("The server accepted the change, but who was added could not be checked. It was meant for {person}.", { person }) + " " + look, EXIT.failed);
    if (!rows) return { changed: true };
    const now = after(rows), other = guessed && rows.find(({ userId, email }) => userId !== before.userId && email?.toLowerCase() === guessed.email.toLowerCase() && !guessed.known.some(old => old.userId === userId));
    if (other) throw new CliError(t("The address {email} belongs to {other} now, who is new in the workspace: the server may have added them, and not {person}.", { email: guessed!.email, other: memberName(other), person }) + " " + look, EXIT.changed);
    if (now.role !== role) throw new CliError(t("The change was saved, but somebody else changed it again: {member}", { member: memberLine(now) }), EXIT.changed);
    return { now, changed: true };
  }

  /** Without an answer it could not be read again. */
  async function sendEdit(c: ReslopeClient, id: string, change: { name: string } | { disabled: boolean }, done: (row: Workspace) => boolean) {
    await save(() => c.editWorkspace(id, change), { need: ["ok"] });
    const now = (await c.workspaces().catch(() => undefined))?.tenants.find(row => row.id === id);
    if (now && !done(now)) throw new CliError(t("The change was saved, but somebody else changed the workspace again: {workspace}", { workspace: workspaceLine(now) }), EXIT.changed);
    return now;
  }
  return { membersOf, accountClosed, unaddable, addressOf, sendMember, sendEdit };
}

export function administerWorkspaces(session: Session, shared: AdminTools,
  { account, search }: { account: (c: ReslopeClient, person: string) => Promise<AdminAccount>; search: (c: ReslopeClient, q: string) => Promise<AdminAccount[]> }) {
  const { program, io, client, base, emit, next, repair, confirmation, json } = session, { say, asAdmin, save, reports } = shared;
  const spaces = reports("workspace", { view: workspaceView, line: workspaceLine, name: workspaceName });
  const people = reports("member", { view: memberView, line: memberLine, name: memberName }), invited = reports<Invited>("member", { view: invitedView, line: ({ email }) => email!, name: ({ email, userId }) => userId === null ? email! : `${email} (${userId})` });
  const workspace = program.command("workspace").description(t("List workspaces, create, rename, disable and enable them, and manage their members. All but the list needs extra powers (reslope login --allow) or the operator token of the server"))
    .addHelpText("after", t("show, artifacts, rename, defaults and members work with --allow workspaces in the workspaces you administer. create, disable and enable need --allow admin."));

  const { membersOf, accountClosed, addressOf, sendMember, sendEdit } = workspaceSteps(session, save, search);
  const platform = ({ role }: Workspace) => role === "platform-admin";
  const all = async (c: ReslopeClient) => (await c.workspaces()).tenants;
  /**
   * Runs a command with the workspaces it can see, or refuses. Only an administrator of the server gets this role in the list; to
   * any other, the server says itself whether it administers. With `workspaces`, the address of the workspace decides.
   */
  const manage = (work: (c: ReslopeClient, rows: Workspace[]) => Promise<void>, power: "admin" | "workspaces" = "admin", personal?: true) => asAdmin(async c => {
    const rows = await all(c);
    if (power === "admin" && !rows.some(platform)) await c.adminLog(undefined, 1);
    await work(c, rows);
  }, power, personal);

  /** The one workspace with this ID or slug. */
  async function find(c: ReslopeClient, rows: Workspace[], text: string) {
    const name = text.trim();
    // The address says whether the token lacks the power. That comes first, because the list cannot tell.
    if (name && !rows.some(row => platform(row) || row.id === name || row.slug === name)) await c.workspace(name).catch(error => {
      const { status, code } = answer(error) ?? {};
      if (status !== 404 && code !== "role_required") throw error;
    });
    const found = pick(rows, text, next("workspace list"));
    if (found.id === ANONYMOUS) refuse(t("The workspace {id} holds the artifacts without an owner. It has no members and cannot be changed. See its artifacts: {command}", { id: ANONYMOUS, command: next("admin artifacts list --without-owner") }), "builtin_workspace");
    return found;
  }

  reads(workspace.command("list")).description(t("List your workspaces with your role. An administrator of the server (login --allow admin) and the operator token see all of them, with their numbers of artifacts and accounts"))
    .action(async () => {
      const rows = await (session.chosen().selection?.empowered ? asAdmin(all) : all(client()));
      emit({ workspaces: rows.map(workspaceView) }, () => {
        if (!rows.length) say([t("You are in no workspace.")]);
        for (const row of rows) io.out(workspaceLine(row));
      });
    });

  const id = t("ID or slug of the workspace, in full"), dry = t("show what would happen, and send no change"), sure = t("do it without asking");
  const asks = t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json.");
  interface Flags { dryRun?: true; yes?: true }

  reads(workspace.command("show")).description(t("Show a workspace: its numbers, the artifacts changed last, and the latest records of who changed its members, roles and settings"))
    .argument("<workspace>", id)
    .addHelpText("after", t("The titles of private and deleted artifacts appear here too. A terminal shows the first {shown} artifacts and records, --json up to {sent} of each. A reason can be JSON of the server; it is passed on as text. To find any other artifact that is not deleted: reslope workspace artifacts.", { shown: SHOWN, sent: SENT }))
    .action((name: string) => manage(async (c, rows) => {
      const row = await find(c, rows, name), { sites, audit } = await c.workspace(row.id);
      const artifacts = sites.map(artifactView), records = audit.map(recordView);
      emit({ workspace: workspaceView(row), artifacts, moreArtifactsMayExist: sites.length >= SENT, records, olderRecordsMayExist: audit.length >= SENT }, () => {
        io.out(workspaceLine(row));
        say([artifacts.length ? t("Artifacts, the last changed first:") : t("No artifacts.")]);
        for (const { slug, title, state, ownerId } of artifacts.slice(0, SHOWN)) io.out("  " + artifactLine({ slug, title, state, ownerId }));
        say([records.length ? t("Latest records:") : t("No records.")]);
        for (const { createdAt, action, actorUserId, targetId, reason } of records.slice(0, SHOWN))
          io.out("  " + [when(createdAt), action, targetId, t("by {actor}", { actor: actorUserId ?? t("the operator token or the server") }), reason ?? ""].map(oneLine).join("\t").trimEnd());
        if (Math.max(artifacts.length, records.length) > SHOWN) say([t("There is more: add --json.")]);
      });
    }, "workspaces"));

  reads(workspace.command("artifacts")).description(t("Find any artifact in a workspace by its title or slug, the newest first, also a private one or one that is taken down"))
    .argument("<workspace>", id)
    .option("--query <text>", t("only artifacts with this text in their title or slug, at most 100 characters"))
    .option("--cursor <cursor>", t("nextCursor from the previous page; keep the other options"), checkCursor)
    .addHelpText("after", t("It gives 50 at once and leaves out what is deleted. It says that an artifact is there and whose it is, and opens none."))
    .action((name: string, { query, cursor }: { query?: string; cursor?: number }) => {
      // The server would leave out the rest, and find more than was asked for.
      if (query !== undefined && query.length > 100) usage("--query takes at most 100 characters");
      return manage(async (c, rows) => {
        const row = await find(c, rows, name), show = next("workspace show", row.id);
        if (!(await c.features()).includes("workspace-artifacts")) throw new CliError(t("{base} cannot search in one workspace: its version is too old. See the artifacts changed last: {command}", { base: base(), command: show }), EXIT.failed, { code: "not_supported", next: show });
        const { artifacts: found, nextCursor } = await c.workspaceArtifacts(row.id, { q: query, cursor });
        // Such as the page of a gateway. It must not read as "none", nor hide that there are more.
        if (!Array.isArray(found) || nextCursor !== null && !/^\d+$/.test(nextCursor)) throw new CliError(t("The server sent an empty or incomplete answer."), EXIT.failed);
        const artifacts = found.map(artifactView);
        emit({ workspace: workspaceView(row), artifacts, nextCursor }, () => {
          if (!artifacts.length) say([t(cursor ? "No more artifacts." : query ? "No artifacts match." : "No artifacts.")]);
          for (const artifact of artifacts) io.out(artifactLine(artifact));
        });
        if (nextCursor !== null) io.err(t("Next page: {command}", { command: next(["workspace artifacts", ...flag("query", query), "--cursor " + nextCursor, ...json() ? ["--json"] : []].join(" "), row.id) }));
      }, "workspaces");
    });

  workspace.command("create").description(t("Create a workspace with its first administrator. Its slug and ID can never be changed"))
    .argument("<slug>", t("2 to 63 lower-case letters, digits or hyphens, beginning with a letter; permanent")).argument("<name>", t("name that people see; can be changed"), checkName)
    .requiredOption("--admin <person>", t("the first administrator: email address or user ID of an account"))
    .option("--dry-run", t("say whether the slug is free and what would happen, and send no change"))
    .addHelpText("after", t("The administrator must have signed in once, and cannot be a guest. If the answer of the server is lost, look at \"reslope workspace list\" before you repeat the command."))
    .action((text: string, name: string, { admin, dryRun }: { admin: string; dryRun?: true }) => manage(async (c, rows) => {
      let free: { slug: string; available: boolean };
      try { free = await c.workspaceSlug(text); }
      catch (error) { throw answer(error)?.status === 400 ? new CliError("", EXIT.usage, { cause: error }) : error; }
      const { slug, available } = free, taken = (rows: Workspace[]) => rows.find(row => row.slug.toLowerCase() === slug);
      if (!available) {
        const row = taken(rows);
        refuse(t("The slug {slug} is taken: {workspace}.", { slug, workspace: row ? workspaceName(row) : t("the server does not say by which workspace") }), "slug_taken");
      }
      const person = await account(c, admin), manager = oneLine(`${person.email || person.displayName || "?"} (${person.id})`);
      if (person.disabledAt !== null) refuse(t("The account {person} is disabled.", { person: manager }), "account_disabled");
      const effects = founded(manager);
      const show = (id: string | null) => {
        const row = { id, slug, name, disabledAt: null, role: "platform-admin" as const, defaultUserCount: 0, siteCount: 0 };
        const unchecked = dryRun && t("The server refuses this if the administrator is a guest account.");
        emit({ workspace: workspaceView(row as Workspace), changed: true, administrator: { userId: person.id, email: person.email }, effects, dryRun, ...unchecked && { slugAvailable: true, notChecked: unchecked } }, () => say([
          ...dryRun ? [t("Nothing was sent. The slug {slug} is free. This would happen:", { slug })] : [],
          t("Created: {name}, slug {slug}", { name: id === null ? name : `${name} (${id})`, slug }), ...effects.map(line => "  " + line),
          ...unchecked ? [t("Not checked: {line}", { line: unchecked })] : [],
        ]));
      };
      if (dryRun) return show(null);
      io.err(permanent());
      const { id } = await save(() => c.createWorkspace(slug, name, person.id), { need: ["id"], async doubt() {
        const look = next("workspace list");
        try {
          const row = taken(await all(c));
          return row ? t("A workspace with the slug {slug} exists now: {workspace}. If that is the one you wanted, it was created: do not repeat the command.", { slug, workspace: workspaceName(row) })
            : t("No workspace has the slug {slug} so far, but the server may still finish the request. Look again before you repeat the command: {look}", { slug, look });
        } catch { return t("The workspace may have been created. Look before you repeat the command: {look}", { look }); }
      } });
      show(id);
    }));

  interface Edit {
    title: string;
    /** Asked before the change. */
    question?: string;
    change: { name: string } | { disabled: boolean };
    after(row: Workspace): Workspace;
    done(row: Workspace): boolean;
    effects(row: Workspace): string[];
  }
  const unread = () => io.err(t("The change was saved, but reading it again failed. What follows is what was asked for, not what the server has now."));
  /** Changes a workspace that is not as asked. The server would record the change also when nothing changes. */
  function edit(word: string, { title, question, change, after, done, effects }: Edit, { dryRun, yes }: Flags) {
    const confirm = question ? confirmation(yes ?? dryRun) : undefined;
    return manage(async (c, rows) => {
      const before = await find(c, rows, word);
      // The list is for every member. This asks the server whether the token may manage the workspace.
      await c.workspace(before.id);
      if (done(before)) return spaces.unchanged(before);
      if (dryRun) return spaces.changed({ title, before, after: after(before), effects: effects(before), dryRun });
      if (confirm) {
        await confirm([t(question!, { workspace: workspaceName(before) }), ...effects(before)]);
        if (!yes) {
          const now = (await all(c)).find(row => row.id === before.id);
          if (now && now.name === before.name && done(now)) return spaces.unchanged(now);
          if (!now || (["name", "disabledAt", "defaultUserCount"] as const).some(key => now[key] !== before[key]))
            throw new CliError(t("Nothing was changed. The workspace is not as you saw it any more: {workspace}", { workspace: now ? workspaceLine(now) : t("the server does not list it") }), EXIT.changed);
        }
      }
      const now = await sendEdit(c, before.id, change, done);
      if (!now) unread();
      spaces.changed({ title, before, after: now ?? after(before), effects: effects(before) });
    }, "disabled" in change ? "admin" : "workspaces");
  }

  workspace.command("rename").description(t("Change the name of a workspace. Its slug and ID stay"))
    .argument("<workspace>", id).argument("<name>", t("new name"), checkName).option("--dry-run", dry)
    .action((word: string, name: string, flags: Flags) => edit(word, {
      title: t("Renamed"), change: { name }, after: row => ({ ...row, name }), done: row => row.name === name, effects: () => [permanent()],
    }, flags));

  workspace.command("disable").description(t("Close a workspace: nobody can open its artifacts or publish into it. Nothing is deleted"))
    .argument("<workspace>", id).option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("The built-in workspaces, {shared} and {anonymous}, cannot be disabled. \"reslope workspace enable\" ends it.", { shared: SHARED, anonymous: ANONYMOUS }))
    .action((word: string, flags: Flags) => edit(word, {
      title: t("Disabled"), question: "Disable the workspace {workspace}?", change: { disabled: true }, after: row => ({ ...row, disabledAt: Date.now() }),
      done(row) {
        if (row.id === SHARED) refuse(t("The workspace {id} is built in and cannot be disabled.", { id: SHARED }), "builtin_workspace");
        return row.disabledAt !== null;
      }, effects: disabled,
    }, flags));

  workspace.command("enable").description(t("Open a disabled workspace again"))
    .argument("<workspace>", id).option("--dry-run", dry)
    .action((word: string, flags: Flags) => edit(word, {
      title: t("Enabled"), change: { disabled: false }, after: row => ({ ...row, disabledAt: null }), done: row => row.disabledAt === null, effects: enabled,
    }, flags));

  /** The person, looked up among all accounts. From here on only the user ID counts: an address can move, and several accounts can have it. */
  async function member(c: ReslopeClient, row: Workspace, name: string) {
    // Who administers only the workspace cannot look among all accounts.
    if (!platform(row)) {
      const word = name.trim().toLowerCase(), found = (await membersOf(c, row)).filter(({ userId, email }) => userId === name.trim() || email?.toLowerCase() === word);
      if (found.length === 1) return found[0];
      if (found.length) throw new CliError([t("{count} members have the address {name}. Name one of them by the user ID:", { count: found.length, name }), ...found.map(memberLine)].join("\n"), EXIT.usage, { code: "several_accounts" });
      return refuse(t("{person} is not a member of {workspace}.", { person: name, workspace: workspaceName(row) }), "not_a_member");
    }
    const found = await account(c, name);
    return (await membersOf(c, row)).find(({ userId }) => userId === found.id) ?? outsider(found, row.id);
  }
  function refuseClosed(row: Workspace, member?: Member) {
    if (row.disabledAt !== null) refuse(t("The workspace {workspace} is disabled, so its members cannot be changed. Enable it first: {command}", { workspace: workspaceName(row), command: repair("workspace enable", row.id).line }), "workspace_disabled");
    if (member && member.disabledAt !== null) refuse(accountClosed(member), "account_disabled");
  }
  async function send(c: ReslopeClient, row: Workspace, { title, effects, ...change }: RoleChange & { title: string; effects: string[] }) {
    const { now, changed } = await sendMember(c, row, change), { before, role } = change;
    if (!changed) return people.unchanged(now!);
    if (!now) unread();
    people.changed({ title, before, after: now ?? { ...before, role }, effects });
  }

  /** They are in it already. Only another role that was asked for is a failure. */
  function present(row: Workspace, member: Member, role?: Role) {
    if (role === undefined || member.role === role) return people.unchanged(member);
    refuse(t("{person} is in the workspace already, as {role}. Change the role: {command}", { person: memberName(member), role: roleName(member.role), command: repair("workspace members set --role " + role, row.id, member.userId).line }), "already_member");
  }
  /**
   * Who administers only the workspace cannot look among all accounts. The server then takes whoever has confirmed the address, the oldest
   * account if there are several. The list of members does not say who has confirmed theirs, so that alone proves nobody to be the one.
   */
  async function addByAddress(c: ReslopeClient, row: Workspace, known: Member[], email: string, asked?: Role, dryRun?: true) {
    const role = asked ?? "member", sameAddress = (rows: Member[]) => rows.filter(member => member.email?.toLowerCase() === email.toLowerCase());
    const title = t("Added as {role}", { role: roleName(role) }), effects = joins(role), before: Invited = { workspaceId: row.id, userId: null, email, role: null };
    if (dryRun) return invited.changed({ title, before, after: { ...before, role }, effects, dryRun, unchecked: t("Whether an account has confirmed this address, and whether it is a member already. The server also refuses a guest and a disabled account.") });
    const look = t("Look before you decide what to do: {command}", { command: next("workspace members list", row.id) });
    const added = await save(() => c.changeMember(row.id, { email }, role), { need: ["ok"], doubt: () => t("{person} may be {role} in {workspace} now.", { person: email, role: roleName(role), workspace: workspaceName(row) }) + " " + look }).catch(async error => {
      const status = answer(error)?.status;
      if (status === 409) {
        const members = sameAddress(await membersOf(c, row));
        if (members.length === 1) return members[0];
        throw new CliError(t("Nothing was changed. The account that has confirmed {email} is in the workspace already.", { email }) + " " + look, EXIT.failed, { cause: error, code: "already_member", denied: false });
      }
      if (status !== 404) throw error;
      throw new CliError(t("No account has confirmed the address {email}. Its person has to sign in once first.", { email }), EXIT.failed, { cause: error, code: "not_found", denied: false });
    });
    if ("workspaceId" in added) return present(row, added, asked);
    const { userId = null } = added, rows = await membersOf(c, row).catch(() => undefined);
    // An older server does not say whom it took.
    const joined = userId === null && rows ? sameAddress(rows).filter(member => !known.some(old => old.userId === member.userId)) : [];
    if (!rows || joined.length > 1) {
      unread();
      return invited.changed({ title, before, after: { ...before, userId, role }, effects });
    }
    const now = userId === null ? joined[0] : rows.find(member => member.userId === userId);
    if (now?.role !== role) throw new CliError(t("The change was saved, but somebody else changed it again: {member}", { member: now ? memberLine(now) : t("the server does not list them") }) + " " + look, EXIT.changed);
    people.changed({ title, before: { ...now, role: null, artifactCount: null, removalBlockers: [] }, after: now, effects });
  }

  /** After a question: whether the change is still needed. What somebody said yes to must still be so. */
  async function stillSo(c: ReslopeClient, row: Workspace, before: Member, role: Role | null) {
    const space = (await all(c)).find(({ id }) => id === row.id), now = space && (await membersOf(c, space)).find(({ userId }) => userId === before.userId);
    const terms = ({ email, role, disabledAt, removalBlockers }: Member) => JSON.stringify([email, role, disabledAt, removalBlockers.map(({ code }) => code)]);
    if (space && (now?.role ?? null) === role) {
      people.unchanged(now ?? { ...before, role: null, artifactCount: null, removalBlockers: [] });
      return false;
    }
    if (space && now && space.name === row.name && space.disabledAt === row.disabledAt && terms(now) === terms(before)) return true;
    throw new CliError(t("Nothing was changed. The workspace or the member is not as you saw it any more: {member}", { member: now ? memberLine(now) : t("the server does not list them") }), EXIT.changed);
  }

  workspaceDefaults(session, workspace, shared, { manage: work => manage(work, "workspaces", true), find, view: workspaceView, name: workspaceName });

  const members = workspace.command("members").description(t("List the members of a workspace, add and remove them, and change their role"));
  const person = t("email address or user ID"), roles = () => new Option("--role <role>", t("member or admin (administrator of the workspace)")).choices(["member", "admin"]);

  reads(members.command("list")).description(t("List members with their role, number of artifacts, default workspace, and what blocks their removal"))
    .argument("<workspace>", id)
    .action((word: string) => manage(async (c, rows) => {
      const row = await find(c, rows, word), list = await membersOf(c, row);
      emit({ workspace: workspaceView(row), members: list.map(memberView) }, () => {
        say([list.length ? t("Members of {workspace}:", { workspace: workspaceName(row) }) : t("{workspace} has no members.", { workspace: workspaceName(row) })]);
        for (const member of list) {
          io.out(memberLine(member));
          say(member.removalBlockers.map(({ text }) => "  " + t("Cannot be removed: {text}", { text })));
        }
      });
    }, "workspaces"));

  members.command("add").description(t("Add an account to a workspace, as a member or as an administrator"))
    .argument("<workspace>", id).argument("<person>", person).addOption(roles()).option("--dry-run", dry)
    .addHelpText("after", t("Without --role they become a member. The person must have signed in once with a verified address. If several accounts have it, name one by its user ID; a server without the feature exact-account (reslope server info) then adds none of them. If you administer only the workspace, give the address: the server takes the account that has confirmed it, the oldest if there are several. Guests cannot be added. Their default workspace stays as it is."))
    .action((word: string, name: string, { role, dryRun }: { role?: Role; dryRun?: true }) => manage(async (c, rows) => {
      const row = await find(c, rows, word), known = await membersOf(c, row), found = platform(row) ? await account(c, name) : undefined, wanted = role ?? "member", text = name.trim();
      const already = known.find(({ userId }) => userId === (found?.id ?? text));
      if (already) return present(row, already, role);
      if (!found) {
        if (!text.includes("@")) usage("Name the person by the email address. Only an administrator of the server can add somebody by the user ID");
        return addByAddress(c, row, known, text, role, dryRun);
      }
      const before = outsider(found, row.id);
      refuseClosed(row, before);
      const exact = await c.takesExactAccount(), email = await addressOf(c, found, row.id, exact);
      const title = t("Added as {role}", { role: roleName(wanted) }), effects = joins(wanted);
      if (dryRun) return people.changed({ title, before, after: { ...before, role: wanted }, effects, dryRun, unchecked: t("The server refuses this for a guest account.") });
      await send(c, row, { title, before, role: wanted, adding: { email, known, exact }, effects });
    }, "workspaces"));

  members.command("set").description(t("Change the role of a member"))
    .argument("<workspace>", id).argument("<person>", person).addOption(roles().makeOptionMandatory()).option("--dry-run", dry).option("--yes", t("take the administrator role away without asking"))
    .addHelpText("after", t("With --role member it asks in a terminal, and stops with exit code 2 elsewhere and with --json, unless you add --yes. The only active administrator of a workspace keeps the role."))
    .action((word: string, name: string, { role, dryRun, yes }: Flags & { role: Role }) => {
      const confirm = role === "member" ? confirmation(yes ?? dryRun) : undefined;
      return manage(async (c, rows) => {
        const row = await find(c, rows, word), before = await member(c, row, name);
        if (before.role === null) return refuse(t("{person} is not a member of {workspace}. Add them: {command}", { person: memberName(before), workspace: workspaceName(row), command: repair("workspace members add --role " + role, row.id, before.userId).line }), "not_a_member");
        if (before.role === role) return people.unchanged(before);
        refuseClosed(row, before);
        const last = role === "member" && before.removalBlockers.find(({ code }) => code === "last_administrator");
        if (last) refuse(last.text, last.code);
        const title = t("Role is now {role}", { role: roleName(role) }), effects = role === "admin" ? [administers()] : demoted();
        if (dryRun) return people.changed({ title, before, after: { ...before, role }, effects, dryRun, unchecked: role === "admin" ? t("The server refuses this for a guest account.") : undefined });
        if (confirm) {
          await confirm([t("Take the administrator role in {workspace} from {person}?", { workspace: workspaceName(row), person: memberName(before) }), ...effects]);
          if (!yes && !await stillSo(c, row, before, role)) return;
        }
        await send(c, row, { title, before, role, effects });
      }, "workspaces");
    });

  members.command("remove").description(t("Remove somebody from a workspace, with the roles given to them on single artifacts of it"))
    .argument("<workspace>", id).argument("<person>", person).option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("The server keeps a member whose default workspace this is, who owns artifacts in it, or who is its only active administrator. The command says so first, with what helps."))
    .action((word: string, name: string, { dryRun, yes }: Flags) => {
      const confirm = confirmation(yes ?? dryRun);
      return manage(async (c, rows) => {
        const row = await find(c, rows, word), before = await member(c, row, name);
        if (before.role === null) return people.unchanged(before);
        refuseClosed(row);
        if (before.removalBlockers.length) refuse([t("{person} cannot be removed from {workspace}:", { person: memberName(before), workspace: workspaceName(row) }), ...before.removalBlockers.map(({ text }) => text)].join("\n"), "removal_blocked");
        const title = t("Removed from {workspace}", { workspace: workspaceName(row) }), effects = removed(before);
        if (dryRun) return people.changed({ title, before, after: { ...before, role: null, artifactCount: null }, effects, dryRun });
        await confirm([t("Remove {person} from the workspace {workspace}?", { person: memberName(before), workspace: workspaceName(row) }), ...effects]);
        if (!yes && !await stillSo(c, row, before, null)) return;
        await send(c, row, { title, before, role: null, effects });
      }, "workspaces");
    });
}
