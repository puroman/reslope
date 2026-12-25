import { instanceBrand } from "@reslope/contracts/brand-card";
import type { Translator } from "@reslope/contracts/i18n";
import type { ShellPage } from "./presentation";

/** The title of the browser tab or the window. */
export function pageTitle(data: ShellPage, t: Translator): string {
  const name = instanceBrand(data.instance?.displayName).displayName;
  const share = data.page === "share" ? data.share : undefined;
  const shareTitle = (share?.kind === "read" && share.publicCard ? share.title : undefined) ?? t(share?.kind === "gone" ? "This link is no longer valid" : "Protected content");
  const headings = {
    account: t("Account"),
    "notification-target": t("Notifications"),
    claim: t("Add browser-created artifacts to my account"),
    tenants: t("Tenant settings"),
    "admin-console": t("Administration"),
    "sharing-preferences": t("Sharing preferences"),
    authorization: t("Authorization"),
    "agent-setup": t("Publish skill — for AI / agents"),
    "agent-reference": t("Full publishing guide"),
    home: name,
    authorize: t("Connect an application"),
    activate: t("Device authorization"),
    "main-passcode": t("Enter the passcode"),
    "reader-denied": t("Access denied"),
    "reader-version-missing": t("Version not found"),
    collection: t("Collection"),
    share: shareTitle,
    artifact: data.page === "artifact" ? data.artifact.title : "",
    gone: t("Artifact unavailable"),
    "not-found": t("Page not found"),
    forbidden: t("Access denied"),
    unavailable: t("Failed to load"),
  };
  return data.page === "home" ? name : `${headings[data.page]} — ${name}`;
}
