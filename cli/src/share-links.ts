/** Independent links: what the commands show of one, and what a change to it means. */
import { randomInt } from "node:crypto";
import type { LinkChange, LinkMode, LinkPerson, ShareLink, SharePolicy } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { usage } from "./outcome.js";

const MODES: LinkMode[] = ["view", "comment", "edit"];
const DAY_MS = 86_400_000;
/** As on the server: without the characters that people mistype. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const newPasscode = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

const sameEmail = (person: LinkPerson, email: string) => person.email?.toLowerCase() === email;
export const samePerson = (a: LinkPerson, b: LinkPerson) => !!a.userId && a.userId === b.userId || !!b.email && sameEmail(a, b.email.toLowerCase());

/** The fields to show. The address of a link is its secret, so it is not one of them. */
export function linkView({ id, label, policy, mode, versionId, expiresAt, status, hasPasscode, createdAt, grants }: ShareLink) {
  return { id, label, policy, mode, versionId, expiresAt, status, hasPasscode, createdAt,
    people: grants.map(({ userId, email, displayName, pending }) => ({ userId, email, displayName, pending })) };
}

export const personName = ({ email, displayName, userId, pending }: LinkPerson) =>
  oneLine(email || displayName || userId || "?") + (pending ? " " + t("(pending)") : "");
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

/** What a request changes on this link, and the link afterwards. What is already so is left out. */
export function planLink(present: ShareLink, request: LinkRequest, now = Date.now()) {
  const { policy = present.policy, mode = present.mode, newPasscode: replace } = request, expires = request.expires === "never" ? null : request.expires;
  const label = request.label === undefined ? present.label : request.label.trim() || null;
  const versionId = request.versionId === undefined ? present.versionId : request.versionId === "latest" ? null : request.versionId;
  if (replace && policy !== "passcode") usage(t("This link has policy {policy}. Only a link with policy passcode has a passcode.", { policy }));
  if (request.add?.length && policy !== "people") usage(t("This link has policy {policy}, so naming people on it changes nothing. Add --policy people.", { policy }));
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

  const listed = (email: string) => present.grants.some(person => sameEmail(person, email));
  const add = [...new Set(request.add)].filter(email => !listed(email)), remove = [...new Set(request.remove)].filter(listed);
  const expiresAt = terms.expiresInDays === undefined ? present.expiresAt : terms.expiresInDays === null ? null : now + terms.expiresInDays * DAY_MS;
  const after: ShareLink = { ...present, label, policy, mode, versionId, expiresAt, hasPasscode: policy === "passcode",
    status: expiresAt === null || expiresAt > now ? "live" : "expired",
    grants: [...present.grants.filter(person => !remove.some(email => sameEmail(person, email))), ...add.map(email => ({ userId: null, email, displayName: null }))] };
  return { terms, needsPasscode, add, remove, after, changed: needsPasscode || !!(Object.keys(terms).length || add.length || remove.length) };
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
  if (MODES.indexOf(after.mode) > MODES.indexOf(before.mode))
    found.push(t(after.mode === "edit" ? "Those who can open it and are signed in can edit the artifact and comment." : "Those who can open it and are signed in can comment."));
  // A link that follows the newest version opens the official one too, and no other.
  if (after.versionId !== before.versionId)
    found.push(after.versionId ? t("It shows version {id}, also when that is an older one.", { id: after.versionId }) : t("It shows the newest version and each later one, and also opens the official version."));
  if (before.status === "expired") found.push(t("It had expired, and works again."));
  else if (before.expiresAt !== null && (after.expiresAt === null || after.expiresAt > before.expiresAt)) found.push(t("It works for longer than before."));
  return found;
}
