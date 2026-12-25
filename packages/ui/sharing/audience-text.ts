import type { ShareBinding } from "@reslope/contracts/share-panel";
import { AUDIENCE_LABELS, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { useUi } from "../runtime";
import type { AccessAudience } from "./share-model";

const HINTS: Record<AccessAudience, string> = {
  private: "Only the owner and people and groups on the list.",
  tenant: "They sign in with an account in this workspace.",
  login: "Everyone with an account on this server, except guests.",
  passcode: "They open the link and enter the passcode. They can view, not edit.",
  anyone: "No sign-in needed.",
};
const PEOPLE: Record<AccessAudience, string> = {
  private: "people added by name", tenant: "members of this workspace", login: "signed-in users",
  passcode: "people with the passcode", anyone: "anyone with the link",
};

/** Names audiences and people. Where sign-in is limited to some domains, the text names them. */
export function useAudienceText() {
  const { t, emailDomains } = useUi();
  const domains = emailDomains.join(", ");
  const text = (audience: SharingPolicy["audience"], general: string, limited: string) =>
    audience === "login" && domains ? t(limited, { domains }) : t(general);
  return {
    label: (audience: SharingPolicy["audience"]) => text(audience, AUDIENCE_LABELS[audience], "People at {domains}"),
    hint: (audience: AccessAudience) => text(audience, HINTS[audience], "They sign in with a {domains} account."),
    /** For the middle of a sentence. */
    people: (audience: AccessAudience) => text(audience, PEOPLE[audience], "people at {domains}"),
    /** Who may edit when the link of this audience lets people edit. An open link still asks editors for an account. */
    editors: (audience: AccessAudience) => audience === "anyone" ? text("login", "everyone with an account", "people at {domains}")
      : text(audience, PEOPLE[audience], "people at {domains}"),
    subject({ person, subject, subjectName }: Pick<ShareBinding, "person" | "subject" | "subjectName">) {
      if (person) return person.name || person.email || t("Workspace member");
      if (subject.type === "everyone") return t("Anyone, even without signing in");
      return subjectName || t(subject.type === "tenant" ? "All members of this workspace" : "Workspace member");
    },
  };
}
