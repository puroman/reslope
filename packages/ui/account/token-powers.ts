import type { Translator } from "@reslope/contracts/i18n";

/** The words for an extra power of a token, on the page that approves it and in Settings. Nothing for a power without words. */
export function power(scope: string, t: Translator) {
  switch (scope) {
    case "sign-ins": return { title: t("Manage your sign-ins"), description: t("See, create, approve and end your sign-ins and connected apps") };
    case "connectors": return { title: t("Connect services to your artifacts"), description: t("Store keys for Live connectors, approve what they fetch and start connections to Google Docs and Linear") };
    case "workspaces": return { title: t("Manage your workspaces"), description: t("Change the members and settings of the workspaces you administer") };
    case "admin": return { title: t("Manage this server"), description: t("Change the accounts, artifacts and settings of everyone on it") };
    case "artifacts": return { title: t("Open anyone's artifacts"), description: t("Manage who can open the artifacts of the server or workspaces you administer. Administrators of the server can also download them. Each time needs a reason, which is recorded") };
  }
}
