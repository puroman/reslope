import { useEffect } from "react";
import { useLocation, useRevalidator } from "react-router";
import AuthorizationConsole from "@reslope/ui/sharing/authorization-console";
import Settings from "@reslope/ui/account/settings";
import SignInLanding from "@reslope/ui/account/sign-in-landing";
import { useUi } from "@reslope/ui/runtime";
import TenantSettings from "@reslope/ui/tenants/tenant-settings";
import { PageWorkspace } from "./page-workspace";
import type { AccountRoute, ShellPage } from "./presentation";
import { SessionGuard } from "./session-guard";
import { SettingsShell } from "./settings-layout";
import { loginPath } from "./paths";
import { useWorkspaceAccount } from "./use-workspace-account";
import { WorkspaceLayout } from "./workspace-layout";

/** What someone sees who has to sign in first. A sign-in in another tab opens the page here too. */
export function AccountLanding({ instance }: { instance: ShellPage["instance"] }) {
  const { path } = useUi();
  const { pathname, search } = useLocation();
  const { account } = useWorkspaceAccount(true);
  useEffect(() => { if (account.user) window.location.reload(); }, [account.user]);
  const destination = path(pathname + search);
  const guestUrl = instance?.guestSignInEnabled ? path(loginPath(destination, true)) : undefined;
  return <main id="main" tabIndex={-1}><SignInLanding instance={instance} loginUrl={path(loginPath(destination))} guestUrl={guestUrl} /></main>;
}

export function AccountPage({ data }: { data: Extract<ShellPage, { page: AccountRoute }> }) {
  const { t } = useUi();
  const { search } = useLocation();
  const { revalidate } = useRevalidator();
  const { account } = data;
  if (!account.user && account.oidcEnabled) return <AccountLanding instance={data.instance} />;
  if (data.page === "account") return <PageWorkspace title={t("Settings")} account={account}>
    <SessionGuard userId={account.user?.id ?? null}>
      <Settings account={account} requested={new URLSearchParams(search).get("tab")} onClaimed={() => void revalidate()} />
    </SessionGuard>
  </PageWorkspace>;
  return <WorkspaceLayout account={account}><SessionGuard userId={account.user?.id ?? null}><SettingsShell account={account}>
    {data.page === "tenants" ? <TenantSettings /> : <AuthorizationConsole />}
  </SettingsShell></SessionGuard></WorkspaceLayout>;
}
