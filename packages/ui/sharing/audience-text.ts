import { AUDIENCE_LABELS, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { useUi } from "../runtime";
import type { AccessAudience } from "./main-sharing-model";

const HINTS: Record<AccessAudience, string> = {
  private: "Only the owner and people with access can open this link.",
  tenant: "Open the link and sign in with an account in this organization.",
  login: "Open the link and sign in to access.",
  anyone: "Anyone with the link can access, without signing in or entering a passcode.",
  passcode: "Open the link and enter the correct passcode to access.",
};

/** Names audiences for people. Where sign-in is limited to some domains, the text names them. */
export function useAudienceText() {
  const { t, emailDomains } = useUi();
  const domains = emailDomains.join(", ");
  const text = (audience: SharingPolicy["audience"], general: string, limited: string) =>
    audience === "login" && domains ? t(limited, { domains }) : t(general);
  return {
    label: (audience: SharingPolicy["audience"]) => text(audience, AUDIENCE_LABELS[audience], "People at {domains}"),
    hint: (audience: AccessAudience) => text(audience, HINTS[audience], "Open the link and sign in with a {domains} account."),
  };
}
