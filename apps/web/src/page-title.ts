import { instanceBrand } from "@reslope/contracts/brand-card";
import type { Translator } from "@reslope/contracts/i18n";
import type { ShellPage } from "./presentation";

/** The title of the browser tab or the window. */
export function pageTitle(data: ShellPage, t: Translator): string {
  if (data.page === "launch") return "Reslope";
  const name = instanceBrand(data.instance?.displayName).displayName;
  const share = data.page === "share" ? data.share : undefined;
  const shareTitle = (share?.kind === "read" && share.publicCard ? share.title : undefined) ?? t(share?.kind === "gone" ? "This link no longer works" : "Protected content");
  const headings = {
    account: t("Settings"),
    inbox: t("Inbox"),
    "notification-target": t("Inbox"),
    administration: t("Administration is in the command line"),
    "agent-setup": t("Connect an agent"),
    "agent-reference": t("Full publishing guide"),
    home: name,
    authorize: t("Connect an application"),
    activate: t("Allow a program"),
    "main-passcode": t("Enter the passcode"),
    "reader-denied": data.page === "reader-denied" && !data.identity.user && data.identity.oidcEnabled ? t("Sign in to view") : t("Access denied"),
    "reader-version-missing": t("Version not found"),
    collection: t("Shared collection"),
    share: shareTitle,
    artifact: data.page === "artifact" ? data.artifact.title : "",
    gone: t("Artifact unavailable"),
    "not-found": t("Page not found"),
    forbidden: t("Access denied"),
    unavailable: t("Could not load this page"),
  };
  return data.page === "home" ? name : `${headings[data.page]} — ${name}`;
}
