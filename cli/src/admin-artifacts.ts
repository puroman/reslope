/** `reslope admin artifacts`: find any artifact, take it down, delete it, bring it back, and give one without an owner an owner. */
import { Option, type Command } from "commander";
import { checkCursor, checkReason, count, everyRow, flag, PAGE, size, when, type AdminTools } from "./admin-shared.js";
import { range } from "./arguments.js";
import type { Session } from "./cli.js";
import type { AdminAccount, AdminArtifact, AdminArtifactState, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";

type State = "live" | "taken-down" | "deleted";
/** A deleted artifact can be taken down as well. It then comes back taken down. */
const stateOf = ({ deletedAt, takenDownAt }: AdminArtifactState): State => deletedAt !== null ? "deleted" : takenDownAt !== null ? "taken-down" : "live";

/** What an administrator needs of an artifact. The server sends more. */
function artifactView(row: AdminArtifact) {
  const { id, slug, title, kind, visibility, tenantId, ownerId, ownerEmail, ownerName, versionCount, byteTotal, updatedAt, takenDownAt, takenDownReason, deletedAt } = row;
  return { id, slug, title, kind, state: stateOf(row), visibility, workspaceId: tenantId, ownerId, ownerEmail, ownerName, versionCount, storageBytes: byteTotal,
    updatedAt, takenDownAt, takenDownReason, deletedAt };
}
const ownerName = ({ ownerId, ownerEmail, ownerName }: AdminArtifact) => ownerId === null ? t("without an owner") : t("owned by {owner}", { owner: `${ownerEmail || ownerName || "?"} (${ownerId})` });
const artifactName = (row: AdminArtifact) => oneLine(`"${row.title}" (${row.slug}), ${ownerName(row)}`);
function artifactLine(row: AdminArtifact) {
  const { slug, title, versionCount, byteTotal, updatedAt, takenDownAt, takenDownReason, deletedAt } = row;
  const states = [
    ...deletedAt === null ? [] : [t("deleted {date}", { date: when(deletedAt) })],
    ...takenDownAt === null ? [] : [t("taken down {date}: {reason}", { date: when(takenDownAt), reason: takenDownReason ?? t("(no reason)") })],
  ];
  return [slug, title, ownerName(row), count(versionCount, "{n} version", "{n} versions"), size(byteTotal), t("changed {date}", { date: when(updatedAt) }), states.join(", ") || t("live")].map(oneLine).join("\t");
}

/**
 * What takeDownSite, restoreTakenDownSite, deleteSiteAsAdmin, undeleteSite and claimSiteAudited do on the server, and the code that
 * decides about reading and writing: src/lib/{admin,db-sites,share,authz}.ts, src/lib/access/, src/lib/data/levels.ts, src/lib/sharing-sql.ts.
 */
const takenDown = (row: AdminArtifact) => [
  row.ownerId === null ? t("Only its anonymous author, people with a role on it and administrators can still open it.") : t("Only its owner, people with a role on it and administrators can still open it."),
  t("Everybody else sees that an administrator took it down. Its separate links stop working."),
  t("Accounts can no longer edit it, comment on it or change its shared data, and its connectors stop. Nothing is removed."),
  t("Nobody gets a message. The owner sees that it is taken down, but not the reason: only administrators see that, in the list and in the log."),
];
const restored = () => [
  t("It opens again for everybody its access allows. Separate links work again, unless they were revoked or have expired."),
  t("Editing, comments, shared data and connectors work again."),
];
const deleted = () => [
  t("Nobody can open it any more, not even its owner or an administrator. Its links stop working."),
  t("Its versions, access, links, comments and shared data are kept for a time that the server sets (see the setup in: reslope admin status). Until then \"admin artifacts undelete\" brings it back."),
  t("After that the server removes its files, comments and shared data, and nobody can recover it."),
  t("Nobody gets a message. The reason is only in the log of the administrators."),
];
const recovered = (row: AdminArtifact) => [
  t("It comes back under the same address, with its versions, access, links, comments and shared data."),
  ...row.takenDownAt === null ? [] : [t("It is still taken down, as before it was deleted. \"admin artifacts restore\" ends that.")],
];
const owned = (row: AdminArtifact, person: string, workspace: string) => [
  t("{person} becomes the owner, with full control: they can edit, share and delete it.", { person }),
  ...row.tenantId === ANONYMOUS ? [
    t("It moves to the workspace {workspace}.", { workspace }),
    t("The anonymous author loses control: the edit token ends, and so does the access of the browser it was published from."),
  ] : [],
  t("Who can open it stays as it is."),
  // An artifact without an owner has no viewers who edit: viewerEditSql in src/lib/sharing-sql.ts.
  ...row.visibility === "private" ? [] : [t("From now on, people who can open it and are signed in can also edit it, unless the workspace or the server limits viewers to reading.")],
  ...row.takenDownAt === null ? [] : [t("It is still taken down.")],
  t("This cannot be undone from here: the server gives an owner only to an artifact without one."),
];
/** Where artifacts without an owner live, and where they go when they get one. */
const ANONYMOUS = "anonymous", SHARED = "init";

interface Change {
  title: string;
  /** Asked before the change. Without it the change can be taken back, so nobody is asked. */
  question?: string;
  /** The states it starts from, and those in which there is nothing left to do. */
  from: State[];
  done: State[];
  send(c: ReslopeClient, slug: string, reason?: string): Promise<{ site: AdminArtifactState }>;
  /** What the server saves, for the preview. */
  preview(row: AdminArtifact, reason?: string): Partial<AdminArtifactState>;
  effects(row: AdminArtifact): string[];
  unchecked?: string;
}

export function administerArtifacts(admin: Command, session: Session, { asAdmin, save, reports }: AdminTools, account: (c: ReslopeClient, person: string) => Promise<AdminAccount>) {
  const { next, repair, confirmation } = session;
  const { changed: report, unchanged, page } = reports("artifact", { view: artifactView, line: artifactLine, name: artifactName });
  const artifacts = admin.command("artifacts").description(t("Find any artifact on the server, take it down, delete it, bring it back, and give one without an owner an owner"));

  artifacts.command("list").description(t("List artifacts of the whole server with their owner, size and state, the last changed first"))
    .option("--query <text>", t("only artifacts with this text in their title, slug or owner's address"))
    .option("--owner <person>", t("only artifacts of this account (email address or user ID)"))
    .addOption(new Option("--without-owner", t("only artifacts without an owner")).conflicts("owner"))
    .addOption(new Option("--state <state>", t("live (default), taken-down or deleted")).choices(["live", "taken-down", "deleted"]))
    .option("--limit <n>", t("artifacts per page (1-200, default 50)"), range(PAGE, "limit must be an integer from 1 to 200"))
    .option("--cursor <cursor>", t("nextCursor from the previous page; keep the other options"), checkCursor)
    .addHelpText("after", t("The titles of private artifacts appear here too. \"live\" means everything that is not deleted, so it includes what is taken down; each row shows its own state. \"deleted\" lists what can still be recovered."))
    .action(({ query, owner, withoutOwner, state, limit = 50, cursor = 0 }: { query?: string; owner?: string; withoutOwner?: true; state?: State; limit?: number; cursor?: number }) => asAdmin(async c => {
      if (owner !== undefined && !owner.trim()) usage("--owner needs an email address or a user ID");
      const ownerId = owner?.includes("@") ? (await account(c, owner)).id : owner?.trim();
      const { sites: rows, total } = await c.adminArtifacts({ q: query, owner: ownerId, anonymous: withoutOwner && 1, state: state === "taken-down" ? "taken_down" : state, limit, offset: cursor });
      page({ rows, total, cursor, limit, command: "admin artifacts list", flags: [...flag("query", query), ...flag("owner", ownerId), ...withoutOwner ? ["--without-owner"] : [], ...state ? ["--state " + state] : []],
        found: "Artifacts {from} to {end} of {total}:", none: "No artifacts match." });
    }));

  /** The search also finds parts of titles, slugs and addresses, so the whole slug is compared here. */
  async function find(c: ReslopeClient, slug: string) {
    for (const state of ["live", "deleted"] as const) {
      const rows = await everyRow(page => c.adminArtifacts({ q: slug.slice(0, PAGE), state, ...page }).then(({ sites, total }) => ({ rows: sites, total })));
      const row = rows.find(row => row.slug === slug);
      if (row) return row;
    }
  }
  async function artifact(c: ReslopeClient, name: string) {
    const slug = name.trim();
    if (!slug) usage("Name the artifact by its slug");
    const row = await find(c, slug);
    if (!row) throw new CliError(t("No artifact has the slug {slug}. Once the server has removed the files of a deleted artifact, it is not listed any more and cannot come back.", { slug }), EXIT.failed,
      { code: "not_found", next: next(["admin artifacts list", ...flag("query", slug)].join(" ")) });
    return row;
  }
  /** Somebody may take the time to answer. What they said yes to must still be there, with the same owner. */
  async function sameAgain(c: ReslopeClient, before: AdminArtifact) {
    const now = await find(c, before.slug);
    if (now?.id === before.id && now.ownerId === before.ownerId) return now;
    throw new CliError(t("Nothing was changed, because the artifact is not the one you saw any more: {artifact}", { artifact: now ? artifactName(now) : t("the server does not list it") }), EXIT.changed);
  }
  function refuseDeleted(row: AdminArtifact, exit: number) {
    if (row.deletedAt === null) return;
    const { line, next } = repair("admin artifacts undelete", row.slug);
    throw new CliError(t("{artifact} is deleted. Recover it first: {command}", { artifact: artifactName(row), command: line }), exit, { code: "artifact_deleted", next });
  }

  async function change(name: string, { title, question, from, done, send, preview, effects, unchecked }: Change, { reason, dryRun, yes }: { reason?: string; dryRun?: true; yes?: true }) {
    const confirm = question ? confirmation(yes ?? dryRun) : undefined;
    await asAdmin(async c => {
      const before = await artifact(c, name);
      /** Reports an artifact that already is as asked. Only a deleted one can be neither that nor changed. */
      const settled = (row: AdminArtifact, exit: number) => {
        const state = stateOf(row);
        if (from.includes(state)) return false;
        if (!done.includes(state)) refuseDeleted(row, exit);
        const kept = reason === undefined || state === "taken-down" && row.takenDownReason === reason;
        unchanged(row, kept ? undefined : t("Your reason was not saved, because nothing changed."));
        return true;
      };
      if (settled(before, EXIT.failed)) return;
      if (dryRun) {
        const after = { ...before, ...preview(before, reason) };
        return report({ title, before, after, effects: effects(after), dryRun, unchecked });
      }
      if (confirm) {
        await confirm([t(question!, { artifact: artifactName(before) }), ...effects({ ...before, ...preview(before, reason) })]);
        if (!yes && settled(await sameAgain(c, before), EXIT.changed)) return;
      }
      let after: AdminArtifact;
      try {
        const { deletedAt, takenDownAt, takenDownReason, updatedAt } = await save(async () => (await send(c, before.slug, reason)).site);
        after = { ...before, deletedAt, takenDownAt, takenDownReason, updatedAt };
      } catch (error) {
        // The server also refuses what is already so, when somebody else was faster.
        const now = answer(error)?.status === 400 ? await find(c, before.slug) : undefined;
        if (now?.id === before.id && settled(now, EXIT.changed)) return;
        throw error;
      }
      if (!done.includes(stateOf(after))) throw new CliError(t("The change was saved, but somebody else changed the artifact again: {artifact}", { artifact: artifactLine(after) }), EXIT.changed);
      report({ title, before, after, effects: effects(after) });
    });
  }

  const dry = t("show the artifact and what would happen, and send no change"), sure = t("do it without asking"), slug = t("slug of the artifact, in full");
  const asks = t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json.");
  interface Flags { reason: string; dryRun?: true; yes?: true }

  artifacts.command("take-down").description(t("Take an artifact offline for everybody except its owner, people with a role on it and administrators. Nothing is removed"))
    .argument("<slug>", slug).requiredOption("--reason <text>", t("why; only administrators see it, in the list and in the log"), checkReason)
    .option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("\"admin artifacts restore\" ends it."))
    .action((name: string, flags: Flags) => change(name, {
      title: t("Taken down"), question: "Take down {artifact}?", from: ["live"], done: ["taken-down"], effects: takenDown,
      preview: (_, reason) => ({ takenDownAt: Date.now(), takenDownReason: reason }), send: (c, slug, reason) => c.setArtifactState(slug, { takenDown: true }, reason),
    }, flags));

  artifacts.command("restore").description(t("End a take-down: the artifact opens again for everybody its access allows"))
    .argument("<slug>", slug).option("--reason <text>", t("why, for the log"), checkReason).option("--dry-run", dry)
    .addHelpText("after", t("For a deleted artifact, use \"admin artifacts undelete\"."))
    .action((name: string, flags: Omit<Flags, "reason"> & { reason?: string }) => change(name, {
      title: t("Restored"), from: ["taken-down"], done: ["live"], effects: restored,
      preview: () => ({ takenDownAt: null, takenDownReason: null }), send: (c, slug, reason) => c.setArtifactState(slug, { takenDown: false }, reason),
    }, flags));

  artifacts.command("delete").description(t("Delete an artifact of anybody. It can be recovered until the server removes its files"))
    .argument("<slug>", slug).requiredOption("--reason <text>", t("why; only administrators see it, in the log"), checkReason)
    .option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("How long a deleted artifact is kept is a setting of the server; the setup in \"reslope admin status\" shows it. After that nobody can recover it."))
    .action((name: string, flags: Flags) => change(name, {
      title: t("Deleted"), question: "Delete {artifact}?", from: ["live", "taken-down"], done: ["deleted"], effects: deleted,
      preview: () => ({ deletedAt: Date.now() }), send: (c, slug, reason) => c.deleteAsAdmin(slug, reason!),
    }, flags));

  artifacts.command("undelete").description(t("Recover a deleted artifact, as long as the server has not removed its files"))
    .argument("<slug>", slug).option("--reason <text>", t("why, for the log"), checkReason).option("--dry-run", dry)
    .addHelpText("after", t("It does not matter who deleted it. An artifact that was taken down before comes back taken down."))
    .action((name: string, flags: Omit<Flags, "reason"> & { reason?: string }) => change(name, {
      title: t("Recovered"), from: ["deleted"], done: ["live", "taken-down"], effects: recovered,
      preview: () => ({ deletedAt: null }), send: (c, slug, reason) => c.setArtifactState(slug, { deleted: false }, reason),
      unchecked: t("The server refuses this once it has started to remove the files."),
    }, flags));

  /** The account that the server would take for this address: it has to be the only one that has verified it. */
  async function recipient(c: ReslopeClient, email: string, row: AdminArtifact) {
    const accounts = await everyRow(page => c.adminUsers({ q: email.slice(0, PAGE), ...page }).then(({ users, total }) => ({ rows: users, total })));
    const [person, ...others] = accounts.filter(row => row.emailVerified && row.email?.toLowerCase() === email.toLowerCase());
    const refuse = (message: string, code: string): never => { throw new CliError(message, EXIT.failed, { code }); };
    if (!person) return refuse(t("No account has signed in with the verified address {email}. The new owner has to sign in once first.", { email }), "user_not_found");
    if (others.length) return refuse(t("{count} accounts have the verified address {email}, and the server does not say which of them would get the artifact. Nothing was changed.", { count: others.length + 1, email }), "several_accounts");
    if (person.disabledAt !== null) return refuse(t("The account {email} ({id}) is disabled.", { email, id: person.id }), "account_disabled");
    const target = row.tenantId === ANONYMOUS ? SHARED : row.tenantId, workspace = person.memberships.find(member => member.id === target);
    if (!workspace) return refuse(t("{email} is not a member of the workspace {id}, where the artifact would be. This adds them, and makes it their default workspace: {command}",
      { email, id: target, command: repair("admin users set-workspace", person.id, target).line }), "not_a_member");
    return { person, workspace };
  }

  artifacts.command("set-owner").description(t("Give an artifact without an owner to an account. This cannot be undone from here"))
    .argument("<slug>", slug).argument("<email>", t("address of the new owner"))
    .option("--dry-run", dry).option("--yes", sure)
    .addHelpText("after", asks + " " + t("The new owner must have signed in with this verified address and be a member of the artifact's workspace; an anonymous artifact goes to the shared workspace, init. The edit token of the anonymous author ends. The server refuses an artifact that has an owner."))
    .action((name: string, address: string, { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), email = address.trim();
      if (!email.includes("@")) usage("Name the new owner by email address");
      return asAdmin(async c => {
        const before = await artifact(c, name);
        refuseDeleted(before, EXIT.failed);
        /** Whether the artifact already belongs to this address. */
        const theirs = (row: AdminArtifact) => row.ownerId !== null && row.ownerEmail?.toLowerCase() === email.toLowerCase();
        const taken = (row: AdminArtifact, exit: number) => new CliError(t("The artifact already has an owner, and the server does not replace one: {artifact}", { artifact: artifactName(row) }), exit, { code: "already_owned" });
        if (theirs(before)) return unchanged(before);
        if (before.ownerId !== null) throw taken(before, EXIT.failed);
        const { person, workspace } = await recipient(c, email, before), newOwner = oneLine(`${person.email} (${person.id})`);
        const title = t("Owner set"), effects = owned(before, newOwner, `${workspace.name} (${workspace.id})`);
        const after = { ...before, tenantId: workspace.id, ownerId: person.id, ownerEmail: person.email, ownerName: person.displayName };
        if (dryRun) return report({ title, before, after, effects, dryRun, unchecked: t("The server refuses this if the workspace is disabled.") });
        await confirm([t("Give {artifact} to {person}?", { artifact: artifactName(before), person: newOwner }), ...effects]);
        if (!yes) {
          refuseDeleted(await sameAgain(c, before), EXIT.changed);
          const now = await recipient(c, email, before);
          if (now.person.id !== person.id) throw new CliError(t("{email} belongs to another account now: {id}. Nothing was changed.", { email, id: now.person.id }), EXIT.changed);
        }
        let ownerId: string;
        try { ({ ownerId } = await save(() => c.setArtifactOwner(before.slug, email))); }
        catch (error) {
          const now = answer(error)?.status === 409 ? await find(c, before.slug) : undefined;
          if (now && theirs(now)) return unchanged(now);
          if (now?.ownerId) throw taken(now, EXIT.changed);
          throw error;
        }
        if (ownerId !== person.id) throw new CliError(t("The address moved to another account meanwhile, and the server gave the artifact to that one: {id}. This cannot be undone from here.", { id: ownerId }), EXIT.changed);
        report({ title, before, after, effects });
      });
    });
}
