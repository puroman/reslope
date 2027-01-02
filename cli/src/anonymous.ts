/**
 * `--anonymous`: work without an account, and `reslope claim`, which puts it into one. The server knows such work again only by a cookie.
 * That proof is stored for its server beside the connections (accounts.ts), and only client.ts sends it.
 */
import type { Command } from "commander";
import { keepProof, storedProof } from "./accounts.js";
import { adminTools, when } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { Me, ReslopeClient, SiteInfo } from "./client.js";
import { plain } from "./copy-transfer.js";
import { STATES } from "./folder-sharing.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { among } from "./workspace.js";

/** What the client needs to act for this computer. */
export const proofFor = (baseUrl: string) => ({ cookie: storedProof(baseUrl), keep: (cookie: string) => keepProof(baseUrl, cookie) });

/** The commands and groups that do nothing without an account. */
const ACCOUNT = new Set(["login", "logout", "whoami", "accounts", "claim", "transfer", "templates", "folders", "pins", "tokens", "apps", "notifications", "shortcuts", "admin", "workspace", "mcp", "defaults", "connectors disconnect", "connectors set-key", "connectors approve", "connectors connect"]);
/** Refuses what --anonymous would have to ignore. */
export function checkAnonymous(command: string, action: Command, { account, tenant }: { account?: string; tenant?: string }) {
  if (account !== undefined) usage("--anonymous works without an account, so leave out --account. Name the server with --base");
  if (tenant !== undefined) usage("--anonymous works without an account, and so without a workspace: leave out --tenant");
  if (ACCOUNT.has(command) || ACCOUNT.has(command.split(" ")[0])) usage(t("reslope {command} needs an account, so it takes no --anonymous. Nothing was sent.", { command }));
  if (action.opts().visibility !== undefined) usage("The server takes --visibility only with an account. Leave it out, and open the artifact afterwards with reslope access SLUG unlisted --anonymous");
}

/** Why the server may have refused a call without an account. */
export const refusedWithout = (c: ReslopeClient) => c.proven
  ? t("With --anonymous, this computer can only use what was published from it without an account. This may belong to somebody else or be in an account by now, the server may allow it only with an account, or {base} is not its public address.", { base: c.baseUrl })
  : t("Nothing was published without an account from this computer to {base}, or the proof is on another one. Without it the server treats you as a visitor.", { base: c.baseUrl });

/** What somebody has to know about an artifact that was just made without an account. Undefined with one. */
export async function made({ next }: Session, c: ReslopeClient, { slug }: { slug: string }) {
  if (!c.anonymous) return;
  if (c.otherProof) throw new CliError(t("{slug} was published, but the server connected it to another proof than the one on this computer. The one here was not replaced, because it opens what you published before. So {slug} cannot be changed or added to an account from here.", { slug }), EXIT.partly, { code: "other_proof" });
  // Asked again: when a publication is repeated, the server sends the answer of the first time.
  const [now, mayChange] = await Promise.all([c.getSite(slug).then(({ site }) => site, (): SiteInfo["site"] => ({})),
    c.permissions(slug).then(({ permissions }) => permissions.canEditContent === true, () => null)]), claim = next("claim", slug), { expiresAt } = now, visibility = now.access ?? now.visibility;
  const lines = [
    t(visibility === "private" ? "Only this computer can open it." : visibility === undefined ? "The server did not say who can open it." : visibility === "public" ? "Everybody can open it."
      : visibility === "unlisted" ? "Anyone with the link can open it." : "Its main link is for: {access}.", { access: visibility ?? "" }) + " "
      + t(mayChange ? "Only this computer can change it, with --anonymous." : mayChange === false ? "The server lets nobody change it without an account." : "The server did not say who can change it."),
    expiresAt ? t("The server deletes it after {date}. A change moves that date.", { date: when(expiresAt) }) : t(expiresAt === null ? "The server has set no date to delete it." : "The server did not say when it deletes it."),
    t("The proof that it is yours is only on this computer. If it is lost, only an administrator can give you the artifact."),
    t("Put it into an account after signing in: {command}", { command: claim }),
  ];
  return { fields: { visibility, anonymous: { mayChange, expiresAt, proof: "only on this computer", claim } }, lines: lines.map(line => "  " + oneLine(line)) };
}

/** What `find --anonymous` lists without words. */
export async function published({ client, base, next }: Session) {
  const c = client(false, false);
  if (!c.proven) return { rows: [], none: t("Nothing was published without an account from this computer to {base}.", { base: base() }) };
  const { owned } = await c.anonymousFeed().catch(error => {
    if (answer(error)?.status !== 404) throw error;
    const claim = next("claim");
    throw new CliError(t("This server does not list work without an account. Words find it: {find}. After signing in, this lists all of it, unless the server is too old: {claim}", { find: next("find WORDS"), claim }), EXIT.failed, { cause: error, code: "not_supported", denied: false, next: claim });
  });
  if (!Array.isArray(owned)) throw new CliError("The server did not send the list.");
  return { rows: owned, none: t("The server has nothing for the proof on this computer. It was deleted, or it is in an account now.") };
}

export function claiming(session: Session) {
  const { program, opened, make, client, chosen, emit, next, confirmation } = session, { say } = adminTools(session);
  const list = (slugs: string[]) => slugs.join(", ");

  /** Who adds them. No extra power is needed, but it has to be a person of this server. */
  function person({ user, operator }: Me) {
    if (operator) usage("The operator token cannot do this: the artifacts go to a person. Unset RESLOPE_TOKEN and sign in. To give an artifact without an owner to an account, use reslope admin artifacts set-owner SLUG EMAIL");
    if (!user) throw new CliError("Adding artifacts to an account needs a personal sign-in.", EXIT.signIn, { denied: true });
    if (user.guest) throw new CliError("This is a guest account, and guests cannot own artifacts. Nothing was sent.", EXIT.failed, { code: "guest" });
    return user;
  }
  /** Which of these are mine. The server lists here every artifact that I own, and no other. */
  async function mine(c: ReslopeClient, slugs: string[]) {
    const found: string[] = [];
    for (let at = 0; at < slugs.length; at += STATES) {
      const part = slugs.slice(at, at + STATES), { states } = await c.sharingSummary(part);
      found.push(...part.filter(slug => Object.hasOwn(states, slug)));
    }
    return found;
  }

  program.command("claim").description(t("Put artifacts that were published without an account from this computer into your account. Without a slug, only lists them"))
    .argument("[slug...]", t("artifact identifiers")).option("--all", t("all that the list shows"))
    .option("--workspace <workspace>", t("the workspace they go to: ID or slug (default: your default workspace)"))
    .option("--dry-run", t("show what would happen, and change nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("The everyday sign-in is enough. It shows what is added, and to which workspace. Without --yes it then asks in a terminal, and stops with exit code 2 elsewhere and with --json. Exit code 5: some were not added. You can repeat the command: what is yours already stays as it is."))
    .action(async (names: string[], { all, workspace, dryRun, yes }: { all?: true; workspace?: string; dryRun?: true; yes?: true }) => {
      const asked = [...new Set(names)], only = !asked.length && !all;
      if (asked.length && all) usage("Give slugs or --all, not both");
      if (only && (workspace !== undefined || dryRun || yes)) usage("Say which artifacts: give their slugs, or --all");
      const confirm = only ? undefined : confirmation(yes ?? dryRun), c = client(), user = person(await c.me()), cookie = storedProof(c.baseUrl);
      // One token for all of it, so the account cannot change between the question and the answer.
      opened.claimed = cookie?.split("=")[1];
      const prover = make(c.baseUrl, chosen().selection!.token).setContext({ anonymous: { cookie } });
      const { sites: waiting } = cookie ? await prover.adoptable().catch(error => {
        if (answer(error)?.status !== 404) throw error;
        throw new CliError("This server is too old: it cannot put work without an account into one from here. Nothing was sent.", EXIT.failed, { cause: error, code: "not_supported", denied: false });
      }) : { sites: [] };
      if (!Array.isArray(waiting)) throw new CliError("The server did not send the list.");
      const line = ({ slug, title }: { slug: string; title: string }) => `  ${slug}  ${title}`;
      if (!confirm) return emit({ artifacts: waiting, account: user.email ?? user.id }, () => say(waiting.length
        ? [t("Published without an account from this computer:"), ...waiting.map(line), t("Add them to {account}: {command}", { account: user.email ?? user.id, command: next("claim --all") })]
        : [t("Nothing is waiting: no artifact without an account belongs to this computer.")]));

      const rows = all ? waiting : waiting.filter(row => asked.includes(row.slug)), others = asked.filter(slug => !rows.some(row => row.slug === slug));
      const alreadyMine = others.length ? await mine(c, others) : [], unknown = others.filter(slug => !alreadyMine.includes(slug));
      if (unknown.length) throw new CliError(t("Nothing was sent. The proof on this computer is not for: {slugs}. They were published from another computer, are in another account by now, or are gone.", { slugs: list(unknown) }), EXIT.failed, { code: "not_found", next: next("claim") });
      if (!rows.length) return emit({ artifacts: [], alreadyMine, changed: false, dryRun }, () => say([alreadyMine.length ? t("Nothing changed. Yours already: {slugs}", { slugs: list(alreadyMine) }) : t("Nothing is waiting: no artifact without an account belongs to this computer.")]));

      const { defaultTenant, tenants } = await c.sharingWorkspaces(), named = workspace ?? await c.tenant(), wanted = named ?? defaultTenant?.id;
      const place = named === undefined ? tenants.find(row => row.id === wanted) : await among(c, tenants, named, next("workspace list"));
      if (!place) usage([t(wanted === undefined ? "You have no default workspace. Choose one with --workspace." : "You are not in the workspace {id}, or it is disabled. Choose another one with --workspace.", { id: wanted ?? "" }), ...tenants.map(row => oneLine(`  ${row.id}  ${row.name}`))].join("\n"));
      const effects = [
        t("They belong to {account}, in the workspace \"{name}\" ({id}).", { account: user.email ?? user.id, name: place.name, id: place.id }),
        t("Who can open them stays as it is. Their addresses, separate links, versions and comments stay too."),
        t("Signed-in people who can open one by its main link can then usually edit it too; reslope access SLUG --viewers view changes that."),
        t("They have no date any more after which the server deletes them."),
        t("The proof on this computer no longer counts for them, so use your sign-in, without --anonymous."),
      ];
      const report = (added: typeof rows, more: object, head: string) => emit({ artifacts: added, workspace: place, account: user.email ?? user.id, alreadyMine, changed: true, effects, ...more }, () =>
        say([head, ...added.map(line), ...effects.map(text => "  " + text), ...alreadyMine.length ? [t("Yours already: {slugs}", { slugs: list(alreadyMine) })] : []]));
      if (dryRun) return report(rows, { dryRun }, t("Nothing was sent. This would be added to your account:"));
      await confirm([t("Add to your account? Artifacts: {n}", { n: rows.length }), ...rows.map(line), ...effects]);

      const slugs = rows.map(row => row.slug), look = next("claim");
      let done: string[] | undefined, lost: unknown;
      try { ({ slugs: done } = await prover.adopt({ tenantId: place.id, accountId: user.id, siteIds: rows.map(row => row.id) })); }
      catch (error) {
        const status = answer(error)?.status;
        if (status !== undefined && status < 500 && status !== 408) throw new CliError(t("Nothing was added.") + " " + plain(describe(error).message), undefined, { cause: error });
        lost = error;
      }
      // Without a clear answer, the account itself shows what arrived.
      const clear = Array.isArray(done), has = clear ? done! : await mine(c, slugs).catch(() => []), added = rows.filter(row => has.includes(row.slug)), notAdded = slugs.filter(slug => !has.includes(slug));
      if (!clear && !added.length) throw new CliError(t("The server did not confirm it. Not in your account so far, or not known: {slugs}. You can repeat the command: what is yours already stays as it is.", { slugs: list(notAdded) }), EXIT.failed, { cause: lost, code: "not_confirmed", denied: false, next: look });
      // The account does not say in which workspace they are.
      if (!clear) effects.shift();
      if (added.length) report(added, { notAdded, ...!clear && { workspace: null } }, t(clear ? "Added to your account:" : "In your account now. The server did not confirm the workspace:"));
      if (notAdded.length) throw new CliError(t(!clear ? "The server did not confirm these: {slugs}. You can repeat the command: what is yours already stays as it is." : "Not added: {slugs}. They were deleted, taken down or added to another account meanwhile.", { slugs: list(notAdded) }), added.length ? EXIT.partly : EXIT.failed, { code: added.length ? undefined : "not_added", next: look });
    });
}
