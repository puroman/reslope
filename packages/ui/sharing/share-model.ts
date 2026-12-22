import type { Translator } from "@reslope/contracts/i18n";
import type { Share, SharePolicy, SiteOpen, Visibility } from "@reslope/contracts/shares";

const DAY_MS = 86_400_000;
type Mode = Share["mode"];

export interface PickedPerson { userId: string | null; email: string | null; displayName?: string | null }
export interface ShareListItem extends Omit<Share, "siteId" | "createdBy" | "createdAnonId"> {
  status: "live" | "revoked" | "expired";
  /** Missing for links from before addresses were stored. */
  url: string | null;
  grants: PickedPerson[];
}
export interface ShareSettings { label: string; mode: Mode; policy: SharePolicy; expiry: ExpiryChoice; people: PickedPerson[] }

export const MODE_LABEL: Record<Mode, string> = { view: "View only", comment: "Can comment", edit: "Can edit" };
export const STATUS_LABEL: Record<ShareListItem["status"], string> = { live: "Active", revoked: "Revoked", expired: "Expired" };
export const POLICY_SHORT: Record<SharePolicy, string> = {
  login: "Signed-in users", people: "Specific people", passcode: "Passcode", public: "Anyone",
};
export const POLICY_HINT: Record<SharePolicy, string> = {
  login: "Anyone who has ever signed in to this site can open it, including colleagues you do not know.",
  people: "Only people on the list can open it; everyone else sees \"no access\".",
  passcode: "The only option that also works for people without an account, and therefore the weakest — a passcode usually travels with the link.",
  public: "No checks at all, same as today's public link: once it is forwarded, it cannot be taken back.",
};
export const EXPIRY_LABEL = {
  never: "Never expires", "7d": "Expires in 7 days", "30d": "Expires in 30 days", "90d": "Expires in 90 days",
};
export type ExpiryChoice = keyof typeof EXPIRY_LABEL;

export function expiryDaysFor(choice: ExpiryChoice) {
  return choice === "never" ? null : Number.parseInt(choice, 10);
}
export function expiryChoiceOf(expiresAt: number | null, now: number): ExpiryChoice {
  if (expiresAt === null) return "never";
  const days = (expiresAt - now) / DAY_MS;
  return days <= 7 ? "7d" : days <= 30 ? "30d" : "90d";
}
export function expiryText(expiresAt: number | null, now: number, t: Translator) {
  if (expiresAt === null) return t("Never expires");
  const days = Math.ceil((expiresAt - now) / DAY_MS);
  return days <= 0 ? t("Expired") : days === 1 ? t("Expires in less than 1 day") : t("Expires in {days} days", { days });
}

/** Restricted links protect nothing while the artifact's own address is open. */
export function needsPrivateNudge(visibility: Visibility, shares: Pick<ShareListItem, "policy" | "status">[]) {
  return visibility !== "private" && shares.some(share => share.status === "live" && share.policy !== "public");
}

export const MIN_SEARCH_CHARS = 2;
export const SEARCH_DEBOUNCE_MS = 250;
export const searchShouldRun = (query: string) => query.trim().length >= MIN_SEARCH_CHARS;
export const isEmailLike = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

export const personKey = ({ userId, email }: PickedPerson) => userId ? `u:${userId}` : `e:${email?.trim().toLowerCase()}`;
export const personLabel = ({ userId, email, displayName }: PickedPerson, t: Translator) => displayName?.trim() || email?.trim() || userId || t("Unknown");
export const invitation = ({ userId, email }: PickedPerson) => userId ? { userId } : { email };
export function removePerson(people: PickedPerson[], person: PickedPerson) {
  return people.filter(other => personKey(other) !== personKey(person));
}
export function addPerson(people: PickedPerson[], person: PickedPerson) {
  return people.some(other => personKey(other) === personKey(person)) ? people : [...people, person];
}

/** Only what the draft really changes, so that saving never restarts an untouched expiry. */
export function shareSettingsPatch(share: ShareListItem, draft: Partial<ShareSettings>, now: number) {
  const patch: { label?: string | null; mode?: Mode; policy?: SharePolicy; expiresInDays?: number | null; grants?: ReturnType<typeof invitation>[] } = {};
  const { label, mode, policy, expiry, people } = draft;
  if (label !== undefined && (label.trim() || null) !== share.label) patch.label = label.trim() || null;
  if (mode && mode !== share.mode) patch.mode = mode;
  if (policy && policy !== share.policy) patch.policy = policy;
  if (expiry && expiry !== expiryChoiceOf(share.expiresAt, now)) patch.expiresInDays = expiryDaysFor(expiry);
  const keys = (list: PickedPerson[]) => list.map(personKey).sort().join("\n");
  if (people && (policy ?? share.policy) === "people" && keys(people) !== keys(share.grants)) patch.grants = people.map(invitation);
  return patch;
}

export type ShareViewRow = SiteOpen & { displayName: string | null; email: string | null };
export const viewerLabel = ({ displayName, email, userId }: Pick<ShareViewRow, "displayName" | "email" | "userId">, t: Translator) =>
  displayName?.trim() || email?.trim() || userId || t("Not signed in");
export function viaLabel(shareId: string, shares: Pick<ShareListItem, "id" | "label" | "policy">[], t: Translator) {
  const share = shares.find(({ id }) => id === shareId);
  return share ? share.label?.trim() || t(POLICY_SHORT[share.policy]) : shareId.slice(0, 8);
}

export function shareDiscussionUrl(url: string) {
  const target = new URL(url);
  target.searchParams.set("comments", "1");
  return target.href;
}
