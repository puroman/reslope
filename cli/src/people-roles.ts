/** Who has a role on an artifact: `reslope access people`, `grant`, `revoke`, `roles` and `managed`, `people search` and `audit`. */
import { InvalidArgumentError, Option, type Command } from "commander";
import { artifactWord } from "./admin.js";
import type { Administered } from "./admin-access.js";
import { checkCursor, PAGE, when } from "./admin-shared.js";
import { quote, reads } from "./arguments.js";
import { audienceText } from "./audience.js";
import type { Session } from "./cli.js";
import type { MainLink, OtherAccess, ReslopeClient, RoleId, RolePerson, RoleRow, SharePanel } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { cannotChange, refused } from "./main-link.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";

const roles = ["viewer", "commenter", "editor", "admin"] as const;
type Role = typeof roles[number];
export const ourRole = (role: RoleId): Role => role === "site-admin" ? "admin" : role;
const kinds = { user: "person", tenant: "workspace", everyone: "everyone" } as const;
type Kind = keyof typeof kinds;

/** What a role allows, by the server's word for it. An empty text goes without saying. */
const allows: Record<string, string> = {
  "site.read": "open it", "site.data.read": "read its shared data", "comment.create": "write comments where they are on", "site.content.edit": "edit it", "site.data.write": "change its shared data",
  "site.history.read": "see earlier versions", "site.source.export": "download its source files", "comment.resolve": "close and reopen comments", "comment.moderate": "delete comments of others",
  "site.rename": "rename it", "site.version.rollback": "restore an earlier version", "site.version.official.manage": "choose the official version", "site.lifecycle.manage": "mark it as a draft or retired",
  "site.sharing.manage": "change who can open it, and make links", "site.members.manage": "give and remove the roles viewer, commenter and editor", "site.audit.read": "see who opened it and what administrators did to it",
  "comment.read": "", "comment.reply": "", "comment.editOwn": "", "comment.deleteOwn": "", "comment.resolveOwn": "", "comment.aggregate": "",
};
const inWords = (codes: string[]) => {
  const known = Object.keys(allows).filter(code => allows[code] && codes.includes(code)).map(code => t(allows[code]));
  return [...known, ...codes.filter(code => !Object.hasOwn(allows, code)).map(code => t("something that this version of the program does not know ({code})", { code: oneLine(code) }))];
};
/** What a role allows. The permissions of admin and editor are the same, but the server also asks for the role itself (`managesShareDiscussions` and `manageable` there). */
const powers = (role?: { id: RoleId; permissions: string[] }) => !role ? [] : [...inWords(role.permissions), ...role.id !== "site-admin" ? []
  : [t("read, close and delete the comments on every independent link, also on ended ones, without having the link"), t("find it in access managed")]];

/** One row of a list. A name cannot start a new field. */
export const cells = (...fields: string[]) => fields.map(oneLine).join("\t").trimEnd();

/** Whom a command means. */
export interface Who { kind: Kind; id: string | null; name: string | null; email: string | null; /** An ID as it was typed, which only the server can check. */ unchecked?: true }
export const person = ({ id, name, email }: RolePerson): Who => ({ kind: "user", id, name, email });
export const holder = (row: RoleRow): Who => row.person ? person(row.person) : { kind: row.subject.type, id: row.subject.id ?? null, name: row.subjectName, email: null };
export const whoView = ({ kind, id, name, email }: Who) => ({ kind: kinds[kind], id, name, email });
/** The address comes first: anybody can choose a name that looks like the address of somebody else. On one line, because an error can have several. */
export function whoText({ kind, id, name, email }: Who) {
  if (kind === "everyone") return t("everyone");
  if (kind === "tenant") return name === null ? t("everyone in its workspace") : t("everyone in the workspace {name}", { name: `"${oneLine(name)}"` });
  return oneLine([email, name && name !== email ? `"${name}"` : "", id && `(${id})`].filter(Boolean).join(" "));
}
/** An address has an @, an ID has none. */
const means = (word: string) => ({ id, email }: { id: string | null; email: string | null }) => word.includes("@") ? email?.toLowerCase() === word.toLowerCase() : id === word;

async function everyPage<T extends { nextCursor: string | null }>(read: (cursor?: string) => Promise<T>) {
  const pages = [await read()];
  for (let cursor = pages[0].nextCursor; cursor; cursor = pages.at(-1)!.nextCursor) pages.push(await read(cursor));
  return pages;
}
type Roster = SharePanel & { title: string };
/** Everybody with a role. A role that comes or goes meanwhile moves the others between the pages, so every page has to give the same number. */
async function look(c: ReslopeClient, slug: string, admin?: Administered): Promise<Roster> {
  const everybody = () => everyPage(cursor => c.sharePanel(slug, cursor));
  // For an administrator the artifact comes first, because the look at its people is recorded.
  const row = admin && await admin.artifact();
  const [pages, { title }] = row ? [await everybody(), row] : await Promise.all([everybody(), c.siteTitle(slug)]).catch(refused(slug));
  const bindings = [...new Map(pages.flatMap(page => page.bindings).map(row => [row.id, row])).values()], last = pages.at(-1)!;
  if (pages.some(page => page.bindingCount !== bindings.length)) throw new CliError("The roles changed while they were read. Try again.", EXIT.changed);
  return { ...last, bindings, title };
}
export function refuse(slug: string, why: string, code = "forbidden"): never {
  throw new CliError(t("Nothing was changed. {slug}: {why}", { slug, why }), EXIT.failed, { code, denied: code === "forbidden" });
}
async function mayChange(slug: string, { canManageMembers }: Pick<SharePanel, "canManageMembers">, admin?: Administered) {
  if (canManageMembers) return;
  if (admin) throw await admin.noRoles();
  refuse(slug, t(cannotChange) + ". " + t("Guests cannot give roles, and an artifact without an owner has none."));
}
const adminOnly = () => t("only its owner can give, change or remove the role admin here, or the operator token of the server. Administrators of its workspace or of the server can do it on the website.");
const isOwner = (admin?: Administered) => admin ? t("this person owns it, and an owner has no role.") : t("this person owns it, and an owner has no role. To give the artifact to somebody else, use reslope transfer.");
function several(word: string, lines: string[]): never {
  throw new CliError([t("{n} people have the address {word}. Name one of them by the ID:", { n: lines.length, word }), ...lines].join("\n"), EXIT.usage, { code: "several_accounts" });
}

/** The one member of the workspace with this address or ID, and what they have besides a role. */
async function member(c: ReslopeClient, slug: string, { siteId, viewerId, bindings }: Roster, word: string) {
  const byAddress = word.includes("@"), rows = (await everyPage(cursor => c.candidates(siteId, byAddress ? word : "", cursor))).flatMap(page => page.subjects).filter(means(word));
  if (!rows.length) refuse(slug, t("no active member of its workspace has the {kind} {word}, and only its members can get a role, but no guests. For anybody else, make an independent link: reslope access links create SLUG --to EMAIL", { kind: byAddress ? t("address") : t("ID"), word }), "not_a_member");
  const { members } = rows[0].email ? await c.shareMembers(slug, rows[0].email) : { members: [] };
  // The operator token belongs to no member, so the server finds nobody for it there.
  const accounts = viewerId === null && rows[0].email ? (await c.adminUsers({ q: rows[0].email, limit: PAGE, offset: 0 })).users : [];
  const found = rows.map(({ id, display_name: name, email }) => {
    const seen = members.find(row => row.person.id === id), confirmed = !!seen?.person.email || accounts.some(row => row.id === id && row.emailVerified);
    return { who: person({ id, name, email: confirmed ? email : null }), access: seen?.access ?? bindings.find(row => row.person?.id === id)?.access ?? null };
  });
  const text = ({ who }: typeof found[number]) => whoText(who) + (who.email ? "" : " " + t("without a confirmed address"));
  if (found.length > 1) several(word, found.map(text));
  // Whoever signs in can claim an address until it is confirmed.
  if (byAddress && !found[0].who.email) refuse(slug, t("the account that gives {word} as its address has not confirmed it, so it can be somebody else: {person}. If you are sure, name it by its ID.", { word, person: text(found[0]) }), "address_not_verified");
  return found[0];
}

/** `access grant` and `access revoke`. With `admin`, for an artifact of somebody else. */
export function givingRoles(session: Session, access: Command, admin?: Administered) {
  const { client, emit, next, confirmation } = session, { say, settle } = tools(session), slugText = t("artifact identifier");
  const people = (slug: string) => next("access people", slug);

  interface Flags { dryRun?: true; yes?: true }
  /** What else lets them in, as far as the server tells. */
  function besides(who: Who, other: OtherAccess | null, { bindings }: Roster, { policy: { audience }, viewerAccess, links }: MainLink, slug: string, leaving: boolean) {
    const main = audienceText(audience), edits = viewerAccess?.effective === "edit" && !["private", "passcode"].includes(audience), own = bindings.filter(row => row.subject.type === "user").length;
    const inherited = other?.inheritedRole, texts: string[] = [];
    if (inherited === "owner") texts.push(t("They own the artifact, so they can do everything with it in any case."));
    else if (inherited === "tenant-admin") texts.push(t("They administer its workspace, so on the website they can open and change it in any case."));
    else if (inherited && !leaving) texts.push(t("They also have the role {role}, because its workspace or everyone has it.", { role: ourRole(inherited) }));
    if (other?.opensMainLink) texts.push(t(edits ? "The main link also lets them open and edit it: {audience}." : "The main link also lets them open it: {audience}.", { audience: main }));
    if (who.kind === "user" && !other) texts.push(t("The server does not say here what else lets them in. The main link is for: {audience}.", { audience: main }));
    if (!leaving) return texts;
    if (who.kind !== "user") texts.push(t("Roles of single people stay: {n}.", { n: own }), t(edits ? "The main link stays too, and whoever it lets in can also edit when signed in, except guests: {audience}." : "The main link stays too: {audience}.", { audience: main }));
    texts.push(...bindings.filter(row => row.subject.type !== "user" && row.subject.type !== who.kind).map(row => t("This role stays: {role} for {who}.", { role: ourRole(row.roleId), who: whoText(holder(row)) })));
    if (audience === "passcode") texts.push(t("Whoever knows the passcode can still open it."));
    if (links) texts.push(t("Independent links that can still let people in: {n}. See them: {command}", { n: links, command: next("access links list", slug) }));
    return [...texts, t("Administrators of its workspace and of the server keep their access.")];
  }

  interface Change { who: Who; other: OtherAccess | null; before?: RoleRow; role: Role | null }
  const nothing = (slug: string, title: string, who: Who, role: Role | null, dryRun?: true) => emit({ slug, title, who: whoView(who), changed: false, dryRun, before: role, after: role }, () =>
    say([role ? t("Nothing changed. {who} has the role {role} already.", { who: whoText(who), role }) : t("Nothing changed. {who} has no role on {slug}.", { who: whoText(who), slug })]));
  /** Shows a change, asks, and sends it once. */
  async function change(c: ReslopeClient, slug: string, found: Roster, { who, other, before, role }: Change, { dryRun }: Flags, confirm: (question: string[]) => Promise<void>) {
    const { siteId, title, viewerId, owner } = found, had = before ? ourRole(before.roleId) : null, id = role === "admin" ? "site-admin" : role;
    if (!found.canManageAdmins && [had, role].includes("admin")) refuse(slug, adminOnly());
    // Only the everyday addresses say what a role allows.
    const [offered, link] = admin ? [undefined, await admin.mainLink()] : await Promise.all([c.roles(siteId, who.kind).then(({ roles }) => roles), c.mainLink(slug)]).catch(refused(slug));
    if (id && offered && !offered.some(row => row.id === id)) refuse(slug, t("the server does not let you give the role {role} to {who}.", { role: role!, who: whoText(who) }));
    const [old, now] = [before?.roleId, id].map(role => powers(offered?.find(row => row.id === role)));
    const gained = now.filter(power => !old.includes(power)), lost = old.filter(power => !now.includes(power)), effects = [
      ...gained.length ? [t("This role newly allows: {list}.", { list: gained.join(", ") })] : [], ...lost.length ? [t("This role no longer allows: {list}.", { list: lost.join(", ") })] : [],
      ...role === "admin" && !admin ? [t("The role admin: {why}", { why: adminOnly() })] : [],
      ...!role ? [] : who.kind === "tenant" ? [t("It is for all members of the workspace, now and later, except guests.")]
        : who.kind === "everyone" ? [t("It is for everybody with an account on this server, except guests. Guests and people without an account can open and read it.")] : [],
      ...!lost.length || !viewerId ? [] : who.id === viewerId ? [t("This is your own role. You may not be able to open the artifact after this, or to take it back.")]
        : who.kind !== "user" && owner?.id !== viewerId ? [t("You do not own the artifact, so this can take away your own access too.")] : [],
      ...besides(who, other, found, link, slug, !role)];
    const line = `${slug} "${title}": ${whoText(who)}: ${had ?? t("no role")} -> ${role ?? t("no role")}`, head = t(!role ? "Remove a role" : had ? "Change a role" : "Give a role");
    const notChecked = dryRun && who.unchecked && !before ? t("Whether this ID belongs to a member of the workspace who is no guest.") : undefined;
    if (!dryRun) {
      await confirm([head + "?", line, ...effects]);
      const subject = { type: who.kind, ...who.kind !== "everyone" && { id: who.id! } }, again = "Nothing was changed. The role changed meanwhile, so look again.";
      const send = (): Promise<object> => !id ? settle(() => c.removeRole(before!.id, before!.revision), "ok", people(slug), again)
        : settle(() => before ? c.changeRole(before.id, id, before.revision) : c.giveRole(siteId, subject, id), ["id", "roleId"], people(slug), again);
      await send().catch(error => {
        const { status, code } = answer(error) ?? {};
        if (error instanceof CliError || code === "insufficient_scope" || code === "role_required" || ![400, 403, 404].includes(status ?? 0)) throw error;
        // The role, or the artifact itself, went away after it was shown.
        if (status === 404) throw new CliError(again, EXIT.changed, { cause: error, next: people(slug) });
        throw new CliError(t("Nothing was changed. {slug}: {why}", { slug, why: admin ? t("the server refused it. The person or the owner is no active member of the workspace, or a guest, or the artifact was taken down meanwhile.") : t("the server refused it. Your own role changed meanwhile, or the person or the owner is no active member of the workspace any more, or a guest.") }), EXIT.failed, { cause: error, code: "forbidden", next: people(slug) });
      });
    }
    emit({ slug, title, who: whoView(who), changed: true, dryRun, before: had, after: role, ...offered && { gained, lost }, effects, ...notChecked && { notChecked } }, () => say([...dryRun ? [t("Nothing was changed. This would happen:")] : [], head, line, ...effects, ...notChecked ? [t("Not checked: {line}", { line: notChecked })] : []]));
  }

  const whom = (value: string) => { if (value.trim()) return value.trim(); throw new InvalidArgumentError(t("give an email address, an ID, workspace or everyone")); };
  const group = (word: string): Kind | undefined => word === "workspace" ? "tenant" : word === "everyone" ? word : undefined;
  const changing = (command: Command) => command.option("--dry-run", t("show what would change, and change nothing")).option("--yes", t("do it without asking"));
  const asks = t("It always shows first what changes. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Exit code 4: the role changed meanwhile, and nothing was saved.");

  changing(access.command("grant").description(t("Give a role on an artifact to a person, its workspace or everyone, or change the one they have")).argument("<slug>", slugText)
    .requiredOption("--to <whom>", t("email address or user ID of a member of its workspace, or workspace, or everyone"), whom).addOption(new Option("--role <role>", admin ? t("what they may do; each includes the ones before it") : t("what they may do: see access roles SLUG")).choices(roles).makeOptionMandatory()))
    .addHelpText("after", (admin ? t("The address must be the whole address of one member. For people outside the workspace and for guests: {command}", { command: "admin artifacts access links create SLUG --to EMAIL --reason REASON." }) : t("The address must be the whole address of one member. For people outside the workspace and for guests, use access links create --to EMAIL. Only the owner or the operator token can give the role admin here.")) + " " + asks)
    .action(async (slug: string, { to, role, ...flags }: Flags & { to: string; role: Role }) => {
      const kind = group(to);
      if (kind === "everyone" && role === "admin") usage("The role admin is for people or for the workspace, not for everyone");
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), found = await look(c, slug, admin), { owner, bindings, siteId } = found;
      await mayChange(slug, found, admin);
      if (!kind && means(to)(owner!)) refuse(slug, isOwner(admin), "is_owner");
      const { who, other } = kind === "everyone" ? { who: { kind, id: null, name: null, email: null }, other: null } : kind ? { who: { kind, email: null, ...admin ? { id: (await admin.artifact()).tenantId, name: null } : (await c.workspaceOf(siteId)).subjects[0] }, other: null }
        : admin ? { who: await admin.member(to), other: null } : await member(c, slug, found, to).then(({ who, access }) => ({ who, other: access }));
      if (who.id === owner!.id) refuse(slug, isOwner(admin), "is_owner");
      const before = bindings.find(({ subject, person }) => who.kind === "user" ? person?.id === who.id : subject.type === who.kind);
      // The role says itself whose it is.
      if (before?.subject.id) who.id = before.subject.id;
      if (before && ourRole(before.roleId) === role) return nothing(slug, found.title, who, role, flags.dryRun);
      await change(c, slug, found, { who, other: other ?? before?.access ?? null, before, role }, flags, confirm);
    });

  changing(access.command("revoke").description(t("Remove the role of a person, the workspace or everyone from an artifact")).argument("<slug>", slugText).requiredOption("--from <whom>", admin ? t("email address or user ID as access show gives it, or workspace, or everyone") : t("email address or user ID as access people shows it, or workspace, or everyone"), whom))
    .addHelpText("after", t("It ends this one role. It also says what can still let them in, such as the main link, an independent link or another role.") + " " + asks)
    .action(async (slug: string, { from, ...flags }: Flags & { from: string }) => {
      const confirm = confirmation(flags.yes ?? flags.dryRun), c = client(), found = await look(c, slug, admin), kind = group(from), { owner, bindings, title } = found;
      await mayChange(slug, found, admin);
      const rows = bindings.filter(row => kind ? row.subject.type === kind : row.person && means(from)(row.person));
      if (rows.length > 1) several(from, rows.map(row => whoText(holder(row))));
      if (rows.length) return change(c, slug, found, { who: holder(rows[0]), other: rows[0].access, before: rows[0], role: null }, flags, confirm);
      if (!kind && means(from)(owner!)) refuse(slug, isOwner(admin), "is_owner");
      const unknown = from.includes("@") ? bindings.filter(row => row.person && !row.person.email) : [];
      if (unknown.length) refuse(slug, [t("nobody with a role has the confirmed address {from}. These have a role but no confirmed address, so name them by the ID:", { from }), ...unknown.map(row => whoText(holder(row)))].join("\n"), "address_not_verified");
      nothing(slug, title, { kind: kind ?? "user", id: kind || from.includes("@") ? null : from, name: null, email: from.includes("@") ? from : null }, null, flags.dryRun);
    });
}

export function peopleAndRoles(session: Session) {
  const { program, io, client, emit, err, next, json } = session, { say } = tools(session), lines = (rows: string[]) => rows.forEach(row => io.out(row)), access = program.commands.find(command => command.name() === "access")!;
  const slugText = t("artifact identifier");

  reads(access.command("people")).description(t("Show who has a role on an artifact: its owner, people, its workspace and everyone")).argument("<slug>", slugText)
    .addHelpText("after", t("The main link and independent links let in others too: see access explain and access links list. The server shows addresses only to whoever may change roles, and only confirmed ones."))
    .action(async (slug: string) => {
      const c = client(false), { title, owner, siteId, canManageMembers, bindings } = await look(c, slug);
      if (!owner) throw new CliError(t("{slug}: the server does not show you who has a role. It shows that to members of its workspace who have access of their own, not to guests, and an artifact without an owner has no roles.", { slug }), EXIT.failed, { code: "forbidden", denied: true });
      const dates = await everyPage(cursor => c.roleDates(siteId, cursor)).then(pages => pages.flatMap(page => page.bindings), error => { if (answer(error)?.status !== 403) throw error; return []; });
      const rows = bindings.map(row => {
        const { createdAt, updatedAt } = dates.find(({ id }) => id === row.id) ?? {};
        return { who: holder(row), role: ourRole(row.roleId), since: createdAt ?? null, changedAt: updatedAt ?? null };
      });
      emit({ slug, title, owner: whoView(person(owner)), roles: rows.map(({ who, ...row }) => ({ ...whoView(who), ...row })), addressesShown: canManageMembers }, () => lines([cells(`${slug} "${title}"`), cells("owner", whoText(person(owner))),
        ...rows.map(({ who, role, since, changedAt }) => cells(role, whoText(who), ...since === null ? [] : [t("since {date}", { date: when(since) })], ...since === changedAt || changedAt === null ? [] : [t("changed {date}", { date: when(changedAt) })])),
        ...rows.length ? [] : [t("Nobody else has a role.")], ...canManageMembers ? [] : [t("Addresses are not shown, because you cannot change roles here now.")]]));
    });

  givingRoles(session, access);

  reads(access.command("roles")).description(t("Show the roles that I can give on an artifact, and what each allows")).argument("<slug>", slugText)
    .action(async (slug: string) => {
      const c = client(), panel = await c.sharePanel(slug).catch(refused(slug)), all = Object.keys(kinds) as Kind[];
      await mayChange(slug, panel);
      const lists = await Promise.all(all.map(async kind => ({ kind, offered: (await c.roles(panel.siteId, kind)).roles }))).catch(refused(slug));
      const rows = roles.flatMap(role => {
        const giving = lists.flatMap(({ kind, offered }) => offered.filter(row => ourRole(row.id) === role).map(row => ({ kind: kinds[kind], allows: powers(row) })));
        return giving.length ? [{ role, to: giving.map(row => row.kind), allows: giving[0].allows }] : [];
      });
      emit({ slug, roles: rows }, () => say([...rows.map(({ role, to, allows }) => t("{role} (for {to}): {allows}", { role, to: to.map(word => t(word)).join(", "), allows: allows.join(", ") })),
        t("With a role for everyone, guests and people without an account can only read."), t("The role admin: {why}", { why: adminOnly() })]));
    });

  reads(access.command("managed")).description(t("List the artifacts that I own or where I have the role admin")).argument("[text...]", t("words in the title, in this order")).option("--cursor <cursor>", t("continue after a page: its nextCursor"), checkCursor)
    .addHelpText("after", t("50 at once. Artifacts where you are an editor are not in this list. The operator token gets all artifacts."))
    .action(async (words: string[], { cursor }: { cursor?: number }) => {
      const text = words.join(" ").trim();
      if (text.length > 100) usage("The server compares at most 100 characters of the title");
      const { resources, nextCursor } = await client().managed(text, cursor);
      emit({ artifacts: resources.map(({ slug, name, tenant_id }) => ({ slug, title: name, workspaceId: tenant_id })), nextCursor }, () =>
        lines(resources.length ? resources.map(({ slug, name }) => cells(slug, name)) : [t("No artifact found that you manage.")]));
      if (nextCursor) err(t("Next page: {command}", { command: next(`access managed --cursor=${nextCursor}${json() ? " --json" : ""}`, ...text ? [text] : []) }));
    });

  reads(program.command("people").description(t("Look up people")).command("search")).description(t("Find members of my workspaces by the beginning of their name or address")).argument("<text...>", t("at least 2 characters"))
    .addHelpText("after", t("At most 10 people, without guests. The server shows only confirmed addresses. For access grant, the person must be in the workspace of the artifact."))
    .action(async (words: string[]) => {
      const text = words.join(" ").trim();
      if (text.length < 2) usage("Give at least 2 characters");
      const { users } = await client().searchPeople(text), found = users.map(({ id, displayName, email }) => person({ id, name: displayName, email })), more = found.length >= 10;
      emit({ people: found.map(({ id, name, email }) => ({ id, name, email })), moreMayExist: more }, () => say([...found.length ? found.map(whoText) : [t("Nobody in your workspaces has a name or a confirmed address that begins like this.")], ...more ? [t("There may be more: write more of the name.")] : []]));
    });

  reads(program.command("audit")).description(t("Show what administrators of the server did to an artifact, newest first")).argument("<slug>", slugText)
    .addHelpText("after", t("Such as looking at it, taking it down or deleting it, with the reason. The server does not say here who it was. You need to manage the artifact."))
    .action(async (slug: string) => {
      const { entries, truncated } = await client().adminActivity(slug), records = entries.map(({ id, action, at, reason }) => ({ id, at, action: artifactWord(action), reason }));
      emit({ slug, records, olderRecordsExist: truncated }, () => lines([...records.length ? records.map(({ at, action, reason }) => cells(when(at), action, reason ?? "")) : [t("No administrator has done anything to it.")], ...truncated ? [t("Older records exist and are not shown.")] : []]));
    });
}
