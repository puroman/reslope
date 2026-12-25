/** `reslope fork`, `transfer`, `export --with-data` and `set --data-copy`: copying an artifact with its shared data, and a new owner for it. */
import { open, rm } from "node:fs/promises";
import { unzipSync } from "fflate";
import { InvalidArgumentError } from "commander";
import { adminTools } from "./admin-shared.js";
import { made } from "./anonymous.js";
import type { Session } from "./cli.js";
import type { ForkData, ReslopeClient } from "./client.js";
import { originText, policyText } from "./folder-sharing.js";
import { oneLine, t } from "./i18n.js";
import { CliError, describe, EXIT, usage } from "./outcome.js";

/** Refuses what would lead to another address of the server, or what the client would leave out of it. */
export const identifier = (value: string) => {
  if (!/^\.*$/.test(value.trim())) return value;
  throw new InvalidArgumentError(t("the identifier is empty or only dots"));
};
/** Older words of the server in the words of the command line. */
export const plain = (text: string) => text.replace(/\btenant(s?)\b/g, "workspace$1").replace(/\bsite(s?)\b/g, "artifact$1");
const DATA_FILE = ".artifact-data/snapshot.sqlite"; // From src/lib/artifact-data-zip.ts.

const notCopied = () => t("Not copied: values that belong to one person, and what you cannot read yourself.");
const amount = ({ documents, collections }: ForkData) => t("documents: {documents}, collections: {collections}", { documents: documents ?? 0, collections: collections ?? 0 });
/** Why the data cannot be copied, or undefined when it can. */
function obstacle({ state, documents }: ForkData) {
  if (state === "disabled") return { code: "data_copy_disabled", reason: t("The owner has turned off copying the shared data, for everybody.") };
  if (state === "empty" || !documents) return { code: "no_shared_data", reason: t("It has no shared data that you could copy.") };
}

function tools(session: Session) {
  const { say, save } = adminTools(session);
  /** Sends a change that must not be repeated blindly. `nothing` is for a refusal, `doubt` for a lost answer, and `next` only reads. */
  const once = <T extends object>(send: () => Promise<T>, need: (keyof T)[], { nothing, doubt, next }: { nothing: string; doubt: string; next: string }) =>
    save(send, { need, next, doubt: () => doubt + " " + next }).catch(error => {
      if (error instanceof CliError) throw error;
      throw new CliError([nothing && t(nothing), plain(describe(error).message)].filter(Boolean).join(" "), undefined, { cause: error });
    });
  return { say, once };
}

async function readForkData(c: ReslopeClient, slug: string, versionId?: string) {
  const found = await c.forkData(slug, versionId), { state, documents, collections } = found.data ?? {};
  if (state === "empty" || state === "disabled" || state === "ready" && Number.isInteger(documents) && Number.isInteger(collections)) return found;
  throw new CliError("Nothing was copied. The server did not say whether the data can be copied.");
}

export function copying(session: Session) {
  const { program, client, emit, next } = session, { say, once } = tools(session);
  program.command("fork").description(t("Copy a remote artifact into a new independent artifact, leaving its source unchanged"))
    .argument("<slug>", t("artifact identifier"), identifier)
    .option("--version-id <id>", t("copy this version (default: the current one)"), identifier)
    .option("--with-data", t("copy the shared data too, or copy nothing"))
    .option("--check", t("only show whether the shared data can be copied, and how much; copies nothing"))
    .addHelpText("after", t("Without --with-data the copy starts with empty data. With it, the copy gets the shared data that you can read. Values that belong to one person are never copied. If the data cannot be copied, nothing is copied. If the answer is lost, look with reslope find before you repeat the command: a repeat makes one more copy."))
    .action(async (slug: string, { versionId, withData, check }: { versionId?: string; withData?: true; check?: true }) => {
      if (check && withData) usage("--check copies nothing, so leave out --with-data");
      const c = client();
      if (check) {
        const { data, allowCopy } = await readForkData(c, slug, versionId), stop = obstacle(data);
        return emit({ slug, versionId, canCopyData: !stop, ...data, othersMayCopy: allowCopy }, () => say([
          stop ? stop.reason : t("The shared data can be copied ({amount}).", { amount: amount(data) }), ...stop ? [] : [notCopied()],
          ...allowCopy === undefined ? [] : [t(allowCopy ? "You allow others to copy the data." : "You do not allow anybody to copy the data.")]]));
      }
      // The answer to a copy does not name the version or the data, and an older server would ignore both. This one it does not know.
      const data = withData || versionId !== undefined ? (await readForkData(c, slug, versionId)).data : undefined, stop = withData && obstacle(data!);
      if (stop) throw new CliError([t("Nothing was copied.") + " " + stop.reason, t("Without --with-data, the copy starts with empty data.")].join("\n"), EXIT.failed, { code: stop.code });
      const copy = await once(() => c.fork(slug, { data: withData && "copy", source_version_id: versionId }), ["slug", "url"],
        { nothing: "Nothing was copied.", doubt: t("The server did not confirm the copy, so there may be one. Look before you repeat it:"), next: next("find") });
      const own = await made(session, c, copy);
      emit({ ...copy, ...own?.fields, ...withData && { data, notCopied: notCopied() } }, () => say([t("Copied {slug}: {url}", { slug, url: c.absolute(copy.url) }),
        ...withData ? [t("With its shared data. Counted just before the copy: {amount}.", { amount: amount(data!) }), notCopied()] : [], ...own?.lines ?? []]));
    });
}

/** `set --data-copy`. The server answers with what it saved. */
export async function setDataCopy(session: Session, slug: string, allow: boolean) {
  const { client, emit, next } = session, { say, once } = tools(session), c = client(), look = next("fork --check", slug), doubt = t("The server did not confirm the change, so it may have been saved. Look:");
  const { allowCopy } = await once(() => c.setDataCopy(slug, allow), ["allowCopy"], { nothing: "", doubt, next: look });
  if (allowCopy !== allow) throw new CliError(doubt + " " + look, EXIT.failed, { next: look });
  const means = allow
    ? t("Whoever can open the artifact can copy the shared data they can read into an artifact of their own. Values that belong to one person are never copied.")
    : t("Nobody can copy the shared data any more, not even you. Copies that exist stay.");
  emit({ slug, dataCopy: allow, means }, () => say([t(allow ? "Copying the data: on." : "Copying the data: off.") + " " + means]));
}

/** Writes the zip with the data to a new file that only this person can read. */
export async function exportWithData(c: ReslopeClient, slug: string, file: string, versionId?: string) {
  const exported = await c.export(slug, versionId, true);
  let found = false;
  try { unzipSync(exported.zip, { filter: ({ name }) => { found ||= name === DATA_FILE; return false; } }); } catch { found = false; }
  if (!found) throw new CliError("Nothing was written. The server did not send the shared data with the files.");
  const handle = await open(file, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
    throw error.code === "EEXIST" ? new CliError(t("{file} exists already. The data goes only into a new file: name one with --out", { file }), EXIT.usage) : error;
  });
  try {
    await handle.writeFile(exported.zip);
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await rm(file, { force: true });
    throw error;
  }
  return exported;
}

export function transferring(session: Session) {
  const { program, client, emit, next, confirmation } = session, { say, once } = tools(session);
  program.command("transfer").description(t("Hand an artifact over to a new owner. You cannot take it back"))
    .argument("<slug>", t("artifact identifier"), identifier)
    .requiredOption("--to <email>", t("verified address of the new owner, a member of the artifact's workspace"), (value: string) => {
      const email = value.trim();
      if (/^[^\s@]+@[^\s@]+$/.test(email)) return email;
      throw new InvalidArgumentError(t("expected an email address"));
    })
    .option("--dry-run", t("show what would happen, and change nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("It shows first what happens to the main link, your access and connections. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. Only the owner can do this, signed in as a person. The new owner must have signed in once and cannot be a guest."))
    .action(async (slug: string, { to, dryRun, yes }: { to: string; dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), c = client(), { user, operator } = await c.me();
      if (!user && operator) usage("The operator token cannot hand over an artifact: only its owner can, signed in as a person. To give an artifact without an owner to an account, use reslope admin artifacts set-owner SLUG EMAIL");
      // The server lists here every artifact that I own, and no other.
      const [{ title, permissions }, { states = {} }] = await Promise.all([c.deletable(slug), c.sharingSummary([slug])]), main = Object.hasOwn(states, slug) ? states[slug] : undefined;
      // In src/lib/schema-seed.ts, whoever may delete an artifact may also hand it over. The server checks it again.
      if (!main || permissions?.canDelete !== true) throw new CliError("Nothing was sent. The server does not let you hand this artifact over. Only its owner can, with a sign-in that may make changes, and not while an administrator has taken it down. One that was published without an account has to be added to an account first.",
        EXIT.failed, { code: "forbidden", denied: true });
      if (user?.email?.toLowerCase() === to.toLowerCase()) return emit({ slug, owner: to, changed: false, dryRun }, () => say([t("Nothing changed: {email} owns it already.", { email: to })]));
      const closes = ["folder", "all"].includes(main.source);
      const effects = [
        t("{email} becomes the owner, with full control: they can edit, share, delete and hand over the artifact.", { email: to }),
        t("You are not the owner any more. You keep only the access that its main link, a separate link or a role gives you."),
        // detachMainLink in src/lib/sharing/main.ts reads the link when the new owner is set, and then a folder of the old one does not count.
        closes ? t("Its main link {origin}, so it closes: it becomes private.", { origin: originText(main.source, main.sourceName) })
          : t("Its main link stays as it is: {policy}. Later changes to sharing defaults do not reach it.", { policy: policyText(main.policy) }),
        ...closes || main.policy.audience === "private" ? [t("So without a role or a separate link, you cannot open it any more.")] : [],
        t("Its address, versions, comments and shared data stay. Separate links and the roles of other people stay too; the new owner can change them."),
        t("Folders and pins belong to each person, so the new owner does not get yours."),
        t("Connections to Google Docs and Linear stop until the new owner connects their own account. Other connectors go on with the keys they have."),
        t("Nobody gets a message from Reslope about it."),
        t("You cannot take it back. Only the new owner can return it, or an administrator who gives a reason for the log."),
      ];
      const report = (more: object, head: string[]) => emit({ slug, title, owner: to, changed: true, mainLinkCloses: closes, effects, ...more }, () => say([...head, ...effects.map(line => "  " + line)]));
      if (dryRun) return report({ dryRun, notChecked: t("Whether this address has an account here that is a member of the workspace and no guest.") },
        [t("Nothing was sent. This would happen to \"{title}\" ({slug}):", { title, slug }), t("Not checked: whether this address has an account here that is a member of the workspace and no guest.")]);
      await confirm([t("Hand over \"{title}\" ({slug}) to {email}?", { title, slug, email: to }), ...effects]);
      const { ownerId } = await once(() => c.transfer(slug, to), ["ok", "ownerId"], { nothing: "Nothing was handed over.", next: next("access show", slug),
        doubt: t("The server did not confirm it, so the artifact may have a new owner. Look before you repeat it; this shows the artifact only while it is yours:") });
      report({ ownerId }, [t("Handed over \"{title}\" ({slug}) to {email}", { title, slug, email: to })]);
    });
}
