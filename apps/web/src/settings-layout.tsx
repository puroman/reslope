import { useCallback, type ReactNode } from "react";
import { useLocation } from "react-router";
import {
  ArrowLeft, Building2, File, KeyRound, LayoutGrid, Lock, Server, Settings, SlidersHorizontal, Users, type LucideIcon,
} from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useAccountLookup } from "@reslope/ui/account/account-lookup";
import { Banner, Button, ConfirmProvider, LucideProvider, NavItem, SettingsLayout, SettingsNavGroup } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { adminNav } from "./admin-routes";

const ADMIN_ICONS: Record<typeof adminNav[number]["view"], LucideIcon> = {
  overview: LayoutGrid, users: Users, tenants: Building2, sites: File, authorization: KeyRound, settings: SlidersHorizontal, system: Server,
};

/** The menu entry that stands for an address. A workspace belongs to the list it was opened from. */
function menuEntry(pathname: string) {
  const page = pathname.replace(/(.)\/$/, "$1");
  return page.startsWith("/admin/tenants/") ? "/admin/tenants" : page;
}

/** The menu around a workspace or administration page. A person's own settings are one page without it. */
export function SettingsShell({ account: { user, isAdmin }, children }: { account: BrowserAccount; children: ReactNode }) {
  const { t, json } = useUi();
  const { pathname } = useLocation();
  const managed = useAccountLookup(isAdmin ? undefined : user?.id, useCallback(async () => {
    const { tenants } = await json<{ tenants: { id: string; role: string; disabledAt: number | null }[] }>("/api/v1/tenants");
    return tenants.some(({ id, role, disabledAt }) => role === "admin" && !disabledAt && id !== "anonymous");
  }, [json]));
  const current = menuEntry(pathname), manages = !!managed.value;
  /** `shown` is for entries that not everyone has. The page someone is on always has its entry. */
  const entry = (href: string, label: string, Icon: LucideIcon, shown = true) =>
    (shown || current === href) && <NavItem key={href} href={href} icon={<Icon />} aria-current={current === href ? "page" : undefined}>{label}</NavItem>;
  const workspace = user && [entry("/tenants", t("Tenant settings"), Building2, manages), entry("/authorization", t("Authorization"), Lock, manages)];

  const menu = <>
    <NavItem href="/" icon={<ArrowLeft />}>{t("Back to library")}</NavItem>
    {user && <NavItem href="/account" icon={<Settings />}>{t("Settings")}</NavItem>}
    {workspace && workspace.some(Boolean) && <SettingsNavGroup heading={t("Organization")}>{workspace}</SettingsNavGroup>}
    {isAdmin && <SettingsNavGroup heading={t("Administration")}>{adminNav.map(({ href, view, label }) => entry(href, t(label), ADMIN_ICONS[view]))}</SettingsNavGroup>}
  </>;
  return <ConfirmProvider><LucideProvider>
    <SettingsLayout label={t("Settings")} sidebar={menu}>
      {managed.status === "error" && user && !isAdmin && <div className="mb-4" data-account-lookup="tenants" role="alert">
        <Banner tone="warning" actions={<Button size="sm" aria-label={t("Retry tenant settings access")} onClick={managed.retry}>{t("Try again")}</Button>}>{t("Could not load tenant settings access.")}</Banner>
      </div>}
      {children}
    </SettingsLayout>
  </LucideProvider></ConfirmProvider>;
}
