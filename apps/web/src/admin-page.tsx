import { useLocation, useNavigate } from "react-router";
import Overview from "@reslope/ui/admin/overview";
import Sites from "@reslope/ui/admin/sites";
import Tenants from "@reslope/ui/admin/tenants";
import Users from "@reslope/ui/admin/users";
import Settings from "@reslope/ui/admin/settings";
import System from "@reslope/ui/admin/system";
import TenantDetail from "@reslope/ui/tenants/tenant-detail";
import AuthorizationConsole from "@reslope/ui/sharing/authorization-console";
import { SessionGuard } from "./session-guard";
import { SettingsShell } from "./settings-layout";
import type { ShellPage } from "./presentation";

export function AdminPage({ data }: { data: Extract<ShellPage, { page: "admin-console" }> }) {
  const location = useLocation();
  const navigate = useNavigate();
  const views = {
    overview: <Overview />, users: <Users />, tenants: <Tenants navigate={navigate} />,
    tenant: data.tenantId && <TenantDetail key={data.tenantId} tenantId={data.tenantId} />,
    sites: <Sites initialAnonymous={new URLSearchParams(location.search).get("anonymous") === "1"} />,
    settings: <Settings />, system: <System />, authorization: <AuthorizationConsole />,
  };
  return <SessionGuard requireAdmin userId={data.account.user?.id ?? null}>
    <SettingsShell account={data.account}>{views[data.view]}</SettingsShell>
  </SessionGuard>;
}
