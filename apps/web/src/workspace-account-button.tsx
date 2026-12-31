import type { BrowserAccount } from "@reslope/contracts/browser";
import { useRevalidator, useLocation } from "react-router";
import { notifyAuthChange } from "@reslope/ui/account/session-change";
import { useUi } from "@reslope/ui/runtime";
import AccountButton from "@reslope/ui/account-button";

export function WorkspaceAccountButton({ account, hasSessionHint, refreshAuth, variant = "avatar" }: {
  variant?: "avatar" | "more";
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  hasSessionHint?: boolean; refreshAuth?: () => void;
}) {
  const { path, json, Link } = useUi();
  const location = useLocation();
  const { revalidate } = useRevalidator();
  const loginHref = (returnTo?: string, switchAccount = false) => {
    const target = returnTo ?? path(location.pathname + location.search + location.hash);
    const query = new URLSearchParams({ return_to: target });
    if (switchAccount) query.set("switch_account", "1");
    return path("/api/auth/login?" + query);
  };
  async function logoutAuth() {
    const result = await json<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" });
    if (!result.ok) throw new Error("Sign-out failed");
    notifyAuthChange();
  }
  return <AccountButton variant={variant} path={location.pathname} account={account} configured={account.oidcEnabled}
          hasSessionHint={hasSessionHint ?? Boolean(account.user)} loginHref={loginHref} refreshAuth={refreshAuth ?? revalidate}
          logoutAuth={logoutAuth}
          Link={Link} />;
}
