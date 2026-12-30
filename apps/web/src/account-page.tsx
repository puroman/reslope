import { useLocation, useRevalidator } from "react-router";
import { CoverPreference } from "@reslope/ui/feed/cover-preference";
import { sha256Hex } from "./sha256";
import Settings from "@reslope/ui/account/settings";
import SignInLanding from "@reslope/ui/account/sign-in-landing";
import { useUi } from "@reslope/ui/runtime";
import { PageWorkspace } from "./page-workspace";
import type { ShellPage } from "./presentation";
import { loginPath } from "./paths";
import { useWorkspaceAccount } from "./use-workspace-account";

/** What someone sees who has to sign in first. A sign-in in another tab opens the page here too. */
export function AccountLanding({ instance }: { instance: ShellPage["instance"] }) {
  const { path } = useUi();
  const { pathname, search } = useLocation();
  useWorkspaceAccount(true, null);
  const destination = path(pathname + search);
  const guestUrl = instance?.guestSignInEnabled ? path(loginPath(destination, true)) : undefined;
  return <main id="main" tabIndex={-1}><SignInLanding instance={instance} loginUrl={path(loginPath(destination))} guestUrl={guestUrl} /></main>;
}

export function AccountPage({ data }: { data: Extract<ShellPage, { page: "account" }> }) {
  const { t } = useUi();
  const { search } = useLocation();
  const { revalidate } = useRevalidator();
  const { account } = data;
  if (!account.user && account.oidcEnabled) return <AccountLanding instance={data.instance} />;
  return <PageWorkspace title={t("Settings")} account={account}>
    <CoverPreference instance={data.instance} viewer={account.user ? sha256Hex(account.user.id) : undefined}>
      <Settings account={account} requested={new URLSearchParams(search).get("tab")} onClaimed={() => void revalidate()} />
    </CoverPreference>
  </PageWorkspace>;
}
