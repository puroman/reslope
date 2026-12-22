import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import AdminTenantsPage from "@reslope/ui/admin/tenants";
import AdminUsersPage from "@reslope/ui/admin/users";
import { LucideProvider, TooltipProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import TenantDetail from "@reslope/ui/tenants/tenant-detail";
import TenantSettings from "@reslope/ui/tenants/tenant-settings";

const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
const [, area, page, id] = location.pathname.split("/");
const screen = area === "tenants" ? <TenantSettings />
  : page === "users" ? <AdminUsersPage />
  : id ? <TenantDetail tenantId={id} />
  : <AdminTenantsPage navigate={path => { document.title = path; }} />;

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={words} path={path => path}><LucideProvider><TooltipProvider><main>{screen}</main></TooltipProvider></LucideProvider></UiProvider>
</StrictMode>);
