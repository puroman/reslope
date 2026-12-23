import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import type { Visibility } from "@reslope/contracts/shares";
import type { DirectoryAccess } from "@reslope/contracts/directory";

export { accessFromAudience } from "@reslope/contracts/directory";
export type CardAccess = DirectoryAccess;

export const CARD_ACCESS_LABELS: Record<CardAccess, string> = {
  private: "Private",
  team: "Team",
  signed_in: "Signed-in only",
  link: "Link",
  public: "Public",
  passcode: "Passcode",
};

export function cardAccess(site: { access?: CardAccess; visibility?: Visibility }): CardAccess | undefined {
  if (site.access) return site.access;
  if (site.visibility === "public") return "public";
  if (site.visibility === "unlisted") return "link";
  return undefined;
}

export function tableAccessLabel(site: { access?: CardAccess; visibility?: Visibility; audience?: SharingPolicy["audience"] },
  t: (key: string) => string, audienceLabel: (audience: SharingPolicy["audience"]) => string): string {
  const { audience } = site;
  if (audience && audience !== "private") return audience === "public" ? t("Public") : audienceLabel(audience);
  if (audience === "private") return t("Private");
  const access = cardAccess(site);
  return access ? t(CARD_ACCESS_LABELS[access]) : "";
}
