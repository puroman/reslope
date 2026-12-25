/** Independent links: what the commands show of one, and what a change to it means. */
import { randomInt } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Command } from "commander";
import type { LinkChange, LinkMode, LinkPerson, ShareLink, SharePolicy } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";

const MODES: LinkMode[] = ["view", "comment", "edit"];
const DAY_MS = 86_400_000;
/** As on the server: without the characters that people mistype. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const newPasscode = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

export interface PasscodePlace { out?: string; showPasscode?: true }
export const passcodeOptions = (command: Command) => command.option("--out <file>", t("write the passcode to this new private file")).option("--show-passcode", t("print the passcode"));
export const fileExists = (file: string) => new CliError(t("{file} exists already. Name a new file for the passcode.", { file }), EXIT.usage);
/** Never overwrites a file. */
export const writePasscode = (file: string, passcode: string) => writeFile(file, passcode + "\n", { mode: 0o600, flag: "wx" })
  .catch((error: NodeJS.ErrnoException) => { throw error.code === "EEXIST" ? fileExists(file) : error; });

const emailOf = (person: LinkPerson) => person.email?.toLowerCase();
const samePerson = (a: LinkPerson, b: LinkPerson) => !!a.userId && a.userId === b.userId || !!a.email && emailOf(a) === emailOf(b);

/** The fields to show. The address of a link is its secret, so it is not one of them. */
export function linkView({ id, label, policy, mode, versionId, expiresAt, status, hasPasscode, createdAt, grants }: ShareLink) {
  return { id, label, policy, mode, versionId, expiresAt, status, hasPasscode, createdAt,
    people: grants.map(({ userId, email, displayName, pending }) => ({ userId, email, displayName, pending })) };
}

/** Somebody without a verified address is only known by their ID, which --remove takes too. */
export const personName = ({ email, displayName, userId, pending }: LinkPerson) =>
  oneLine(email || (displayName ? `${displayName} (${userId})` : userId) || "?") + (pending ? " " + t("(pending)") : "");
const names = (people: LinkPerson[]) => people.map(personName).join(", ");

export function linkLine({ id, label, policy, mode, versionId, expiresAt, status, grants }: ShareLink) {
  const end = expiresAt === null ? t("never expires") : t(status === "expired" ? "expired {date}" : "expires {date}", { date: new Date(expiresAt).toISOString() });
  return [id, oneLine(label ?? "") || t("(no name)"), policy, mode, versionId ? t("version {id}", { id: versionId }) : t("newest version"), end,
    ...status === "revoked" ? [t("revoked")] : [], ...policy === "people" ? [names(grants) || t("nobody invited yet")] : []].join("\t");
}

export interface LinkRequest {
  label?: string; policy?: SharePolicy; mode?: LinkMode; expires?: number | "never"; versionId?: string;
  newPasscode?: boolean; add?: string[]; remove?: string[];
}

/** As on the server, which refuses a longer list as a whole. */
export function assertPeopleFit(people: unknown[]) {
  if (people.length > 500) usage(t("At most 500 people can be saved on a link at once, and this makes {count}", { count: people.length }));
}

/** What a request changes on this link, and the link afterwards. What is already so is left out. */
export function planLink(present: ShareLink, request: LinkRequest, now = Date.now()) {
  const { policy = present.policy, mode = present.mode, newPasscode: replace } = request, expires = request.expires === "never" ? null : request.expires;
  const label = request.label === undefined ? present.label : request.label.trim() || null;
  const versionId = request.versionId === undefined ? present.versionId : request.versionId === "latest" ? null : request.versionId;
  if (replace && policy !== "passcode") usage(t("This link has policy {policy}. Only a link with policy passcode has a passcode.", { policy }));
  if ((request.add || request.remove) && policy !== "people") usage(t("This link has policy {policy}. Only a link with policy people has a list of people.", { policy }));
  if (mode === "edit" && versionId) usage("A link that is fixed to one version cannot allow editing. Add --version-id latest, or choose another --mode.");

  const terms: LinkChange = {};
  if (label !== present.label) terms.label = label;
  if (policy !== present.policy) terms.policy = policy;
  if (mode !== present.mode) terms.mode = mode;
  if (versionId !== present.versionId) terms.versionId = versionId;
  // The days count from now, so a number is always a change.
  if (expires !== undefined && (expires !== null || present.expiresAt !== null)) terms.expiresInDays = expires;
  // The server also makes a passcode up when a link lacks one, but then nobody has a place ready for it.
  const needsPasscode = policy === "passcode" && (!!replace || !present.hasPasscode);

  const { add = [], remove = [] } = request;
  // Somebody can be listed twice, by account and by the address they were invited with.
  const named = present.grants.filter(person => remove.some(who => who === person.userId || who === emailOf(person)));
  const removed = present.grants.filter(person => named.some(other => samePerson(person, other))), kept = present.grants.filter(person => !removed.includes(person));
  const both = add.find(email => remove.includes(email) || removed.some(person => emailOf(person) === email));
  if (both) usage(t("{email} is in both --add and --remove", { email: both }));
  const added = [...new Set(add)].filter(email => !kept.some(person => emailOf(person) === email));
  const grants = [...kept, ...added.map(email => ({ userId: null, email, displayName: null }))];
  if (removed.length || added.length) {
    assertPeopleFit(grants);
    terms.grants = grants.map(({ userId, email }) => userId ? { userId } : { email: email! });
  }
  const expiresAt = terms.expiresInDays === undefined ? present.expiresAt : terms.expiresInDays === null ? null : now + terms.expiresInDays * DAY_MS;
  const after: ShareLink = { ...present, label, policy, mode, versionId, expiresAt, hasPasscode: policy === "passcode",
    status: expiresAt === null || expiresAt > now ? "live" : "expired", grants };
  return { terms, needsPasscode, after, changed: needsPasscode || Object.keys(terms).length > 0 };
}

const opens = {
  public: "Anyone who has the link can open it, without signing in.",
  login: "Everyone who has the link and an account on this server can open it, except guests.",
  passcode: "Anyone who has the link and the passcode can open it, without an account.",
  people: "These people can open it when they are signed in: {names}",
};

/** One sentence for each way in which the link lets more people in, or lets them do more. */
export function moreAccess(before: ShareLink, after: ShareLink) {
  if (after.status !== "live") return [];
  const found: string[] = [], added = after.grants.filter(person => !before.grants.some(old => samePerson(old, person)));
  const invited = after.policy !== "people" ? [] : before.policy === "people" ? added : after.grants;
  if (after.policy === "people" ? before.policy !== "public" && invited.length : after.policy !== before.policy && before.policy !== "public")
    found.push(t(opens[after.policy as keyof typeof opens], { names: names(invited) }));
  if (before.mode === "view" && after.mode !== "view") found.push(t("Everyone who can open it can read its comments."));
  if (MODES.indexOf(after.mode) > MODES.indexOf(before.mode))
    found.push(t(after.mode === "edit" ? "Those who can open it and are signed in can edit the artifact and comment." : "Those who can open it and are signed in can comment."));
  // A link that follows the newest version opens the official one too, and no other.
  if (after.versionId !== before.versionId)
    found.push(after.versionId ? t("It shows version {id}, also when that is an older one.", { id: after.versionId }) : t("It shows the newest version and each later one, and also opens the official version."));
  if (before.status === "expired") found.push(t("It had expired, and works again."));
  else if (before.expiresAt !== null && (after.expiresAt === null || after.expiresAt > before.expiresAt)) found.push(t("It works for longer than before."));
  return found;
}
