/** `reslope access links`: independent links, one at a time. With `admin`, for an artifact of somebody else. */
import { rm } from "node:fs/promises";
import { InvalidArgumentError, type Command } from "commander";
import type { Administered } from "./admin-access.js";
import { quote, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { LinkMode, ReslopeClient, ShareLink, SharePolicy } from "./client.js";
import { t } from "./i18n.js";
import { tools } from "./library.js";
import { CliError, EXIT, usage } from "./outcome.js";
import { assertPeopleFit, linkLine, linkView, moreAccess, newPasscode, passcodeOptions, personName, planLink, writePasscode, type LinkRequest, type PasscodePlace } from "./share-links.js";

export function parsePolicy(value: string) {
  if (["none", "false", "off"].includes(value)) return false;
  if (value === "email") return "people";
  if (["public", "login", "people", "passcode"].includes(value)) return value as SharePolicy;
  throw new InvalidArgumentError(t("policy must be one of public, login, people, email, passcode or none"));
}
function parseMode(value: string) {
  if (["view", "comment", "edit"].includes(value)) return value as LinkMode;
  throw new InvalidArgumentError(t("mode must be view, comment or edit"));
}
/** Collects the addresses of an option that can name several people. */
function parseEmail(value: string, previous: string[] = []) {
  const email = value.trim().toLowerCase();
  if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [...previous, email];
  throw new InvalidArgumentError(t("expected an email address"));
}
/** The same for people who can also be named by user ID. */
const parsePerson = (value: string, previous: string[] = []) => value.includes("@") ? parseEmail(value, previous) : [...previous, value.trim()];
const unchecked = () => t("Not checked: whether the artifact has this version. The server refuses the change if not.");
export const link = (share: { url: string; passcode?: string }) =>
  share.url + (share.passcode ? "  (passcode " + share.passcode + ")" : "");

export function linkCommands(s: Session, access: Command, admin?: Administered) {
  const { io, program, emit, out, err, client, next, repair } = s, { save, look } = tools(s), listing = (slug: string) => next("access links list", slug);
  const links = access.command("links").description(t("Advanced: independent links with their own access and isolated discussion"));
  // For an administrator each look is recorded.
  (admin ? (command: Command) => command : reads)(links.command("list")).description(t("Show the independent links of an artifact: name, who can open it, what they may do, version, expiry and people. Leaves out the secret addresses"))
    .argument("<slug>").option("--show-urls", t("also show the address of each link, which is a secret"))
    .action(async (slug: string, { showUrls }: { showUrls?: true }) => {
      const { shares } = await client().listShares(slug);
      emit({ slug, links: shares.map(share => ({ ...linkView(share), ...showUrls && { url: share.url ?? null } })) }, () => {
        if (!shares.length) out("No independent links.");
        for (const share of shares) io.out(linkLine(share) + (showUrls ? "\t" + (share.url ?? t("(address not stored)")) : ""));
      });
    });
  const revoke = async (slug: string, id: string) => emit(await save(() => client().revokeShare(slug, id), { need: ["ok"], ...look(listing(slug)) }), () => out("Independent share revoked."));
  for (const command of [...admin ? [] : [program.command("revoke-share", { hidden: true }).description(t("Compatibility alias: use access links revoke"))],
    links.command("revoke").description(t("Revoke an independent link; main-link access is unchanged"))])
    command.argument("<slug>").argument("<share-id>").action(revoke);
  const parseLinkPolicy = (value: string) => { const policy = parsePolicy(value); if (!policy) throw new InvalidArgumentError(t("policy is required")); return policy; };
  type Share = Omit<Parameters<ReslopeClient["createShare"]>[1], "policy"> & { policy?: SharePolicy; expires?: number; to?: string[] };
  for (const command of [...admin ? [] : [program.command("share", { hidden: true }).description(t("Compatibility alias: use access links create"))],
    links.command("create").description(t("Create an independent link and isolated discussion; ordinary sharing uses access"))]) command
    .argument("<slug>")
    .option("-p, --policy <policy>", t(admin ? "public | login | people | passcode; required without --to" : "public | login | people | passcode (default: public, or people with --to)"), parseLinkPolicy)
    .option("--to <email...>", t("invite these people; the link then has policy people"), parseEmail)
    .option("--mode <mode>", t("view | comment | edit"), parseMode, "view")
    .option("--version-id <id>", t("pin a view/comment link to this version"))
    .option("-l, --label <label>", t("a label to tell links apart"))
    .option("--expires <days>", t("7, 30 or 90"), (v) => { const n = Number(v); if (![7, 30, 90].includes(n)) throw new InvalidArgumentError(t("expires must be 7, 30 or 90")); return n; })
    .option("--passcode <code>", t("choose the passcode (policy passcode); omitted = generated"))
    .action(async (slug: string, { expires, to, policy = to && "people", ...options }: Share) => {
      if (!policy && admin) usage("Say who can open the link: --policy public, login, people or passcode, or --to EMAIL");
      policy ??= "public";
      if (to && policy !== "people") usage("--to invites people, so it needs --policy people");
      const emails = [...new Set(to)];
      assertPeopleFit(emails);
      const c = client(), created = await save(() => c.createShare(slug, { ...options, policy, expiresInDays: expires }), { need: ["share"], ...look(listing(slug)) });
      let { share } = created, failure: unknown;
      if (emails.length) {
        try { ({ share } = await save(() => c.updateShare(slug, created.share.id, { grants: emails.map(email => ({ email })) }, created.share.revision), { need: ["share"], doubt: () => t("The link was created, but the server did not confirm that these people are invited.") })); }
        catch (error) { failure = error; }
      }
      // Only save makes this kind of error, when it is not clear what happened.
      const { people } = linkView(share), unclear = failure instanceof CliError;
      emit({ ...created, share, ...policy === "people" && { people: unclear ? null : people } }, r => {
        out(link(r));
        if (people.length) io.out(t("Invited: {names}", { names: people.map(personName).join(", ") }));
        if (people.some(person => person.pending)) out("Pending: no account here has this verified address yet. The link opens for them once they sign in with it, if this server lets them sign in.");
      });
      if (failure) {
        // Each address is part of its option, which would otherwise take the slug as well.
        const { line, next } = repair(["access links update", ...emails.map(email => "--add=" + quote(email))].join(" "), slug, share.id);
        const message = failure instanceof Error ? failure.message : String(failure);
        throw new CliError(unclear ? message + "\n" + t("This looks first, and invites whoever is missing: {command}", { command: line }) : `The link was created, but inviting people failed: ${message}. Invite them with: ${line}`, EXIT.partly, { next });
      }
      if (policy === "people" && !to) err("Nobody is invited yet, so nobody can open this link. Invite people with: " + next("access links update --add=EMAIL", slug, share.id));
    });

  type Update = LinkRequest & PasscodePlace & { dryRun?: true };
  passcodeOptions(links.command("update").description(t("Change an independent link in place: its address stays the same"))
    .argument("<slug>").argument("<link-id>", t("ID from access links list"))
    .option("-l, --label <label>", t("a label to tell links apart; \"\" removes it"))
    .option("-p, --policy <policy>", t("who can open it: public | login | people | passcode"), parseLinkPolicy)
    .option("--mode <mode>", t("what they may do: view | comment | edit"), parseMode)
    .option("--expires <days>", t("7, 30 or 90 days from now, or never"), (value): LinkRequest["expires"] => {
      if (value === "never") return value;
      if (["7", "30", "90"].includes(value)) return Number(value);
      throw new InvalidArgumentError(t("expires must be 7, 30, 90 or never"));
    })
    .option("--version-id <id>", t("fix the link to this version, or latest to follow the newest"))
    .option("--new-passcode", t("replace the passcode; needs --out or --show-passcode")))
    .option("--add <email...>", t("invite these people to a link with policy people"), parseEmail)
    .option("--remove <person...>", t("take these people off the link: email address, or the user ID that access links list shows"), parsePerson)
    .option("--dry-run", t("show the link before and after, and change nothing"))
    .addHelpText("after", t("Only what you name changes. Write the slug and the link ID first: --add and --remove take every word that follows them. Everything is saved together or not at all. If somebody else changed the link meanwhile, nothing is saved and the exit code is 4. Whoever loses this link keeps access they have another way, such as a role or the main link."))
    .action(async (slug: string, id: string, { out: file, showPasscode, dryRun, ...request }: Update) => {
      if (!Object.keys(request).length) usage("Give at least one of --label, --policy, --mode, --expires, --version-id, --new-passcode, --add or --remove");
      if ((file !== undefined || showPasscode) && !request.newPasscode && request.policy !== "passcode") usage("--out and --show-passcode are for a new passcode: add --new-passcode or --policy passcode");
      const c = client(), present = (await c.listShares(slug)).shares.find(share => share.id === id);
      if (!present) throw new CliError(t("{slug} has no link {id}", { slug, id }), EXIT.failed, { code: "not_found", next: next("access links list", slug) });
      if (present.status === "revoked") throw new CliError(admin ? "This link is revoked, and a revoked link never comes back." : "This link is revoked, and a revoked link never comes back. Create a new one with reslope access links create.", EXIT.failed, { code: "share_revoked" });
      const { terms, needsPasscode, after, changed } = planLink(present, request);
      if (needsPasscode && file === undefined && !showPasscode) usage("This gives the link a new passcode. Say where it goes: --out FILE, or --show-passcode to print it");
      const report = (link: ShareLink, extra: object = {}) => {
        const more = changed ? moreAccess(present, link) : [];
        emit({ slug, link: linkView(link), changed, ...changed && { before: linkView(present), moreAccess: more }, dryRun, ...extra }, () => {
          if (!changed) return io.out(t("Nothing changed: {link}", { link: linkLine(link) }));
          if (dryRun) out("Nothing was changed.");
          io.out(t("Before: {link}", { link: linkLine(present) }));
          io.out(t(dryRun ? "It would be: {link}" : "Now: {link}", { link: linkLine(link) }));
          for (const line of more) io.out(t("More access: {line}", { line }));
          if (admin && dryRun && terms.versionId) io.out(unchecked());
          if (needsPasscode && present.hasPasscode) out(dryRun ? "The old passcode would stop working." : "The old passcode no longer works.");
        });
      };
      if (!changed) return report(present);
      if (dryRun) {
        await admin?.changeable();
        if (admin && terms.versionId) return report(after, { notChecked: unchecked() });
        if (terms.versionId && !(await c.listVersions(slug)).versions.some(version => version.id === terms.versionId))
          throw new CliError(t("{slug} has no version {id}", { slug, id: terms.versionId }), EXIT.failed, { code: "not_found", next: next("versions list", slug) });
        return report(after);
      }
      const passcode = needsPasscode ? newPasscode() : undefined;
      // Before the server knows it: a passcode that cannot be stored must not replace the one in use.
      if (passcode && file !== undefined) await writePasscode(file, passcode);
      let saved: ShareLink;
      const seen = look(listing(slug)), stored = passcode !== undefined && file !== undefined;
      try {
        saved = (await save(() => c.updateShare(slug, id, { ...terms, passcode }, present.revision), { need: ["share"], ...seen,
          ...stored && { doubt: () => seen.doubt() + "\n" + t("If it was saved, the passcode in {file} is the valid one.", { file }) } })).share;
      } catch (error) {
        // It is the only copy, so it goes only when the server refused for certain.
        if (stored && !(error instanceof CliError)) await rm(file, { force: true });
        throw error;
      }
      report(saved, { ...passcode && { passcodeFile: file, passcode: showPasscode && passcode } });
      if (passcode && !s.json()) {
        if (file !== undefined) io.out(t("The new passcode is in {file}", { file }));
        if (showPasscode) io.out(t("New passcode: {passcode}", { passcode }));
      }
    });
}
