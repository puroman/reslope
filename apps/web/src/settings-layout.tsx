import { useCallback, type ReactNode } from "react";
import { useLocation } from "react-router";
import {
  ArrowLeft, Building2, File, FolderInput, KeyRound, LayoutGrid, Link2, Lock, Plug, Server, SlidersHorizontal, Upload, Users, type LucideIcon,
} from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useAccountLookup } from "@reslope/ui/account/account-lookup";
import { PackageTaskBadge } from "@reslope/ui/account/package-jobs";
import type { PackageJobsModel } from "@reslope/ui/account/use-package-jobs";
import { Banner, Button, ConfirmProvider, Count, LucideProvider, NavItem, SettingsLayout, SettingsNavGroup } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { adminNav } from "./admin-routes";
import "./settings-layout.css";

const ADMIN_ICONS: Record<typeof adminNav[number]["view"], LucideIcon> = {
  overview: LayoutGrid, users: Users, tenants: Building2, sites: File, authorization: KeyRound, settings: SlidersHorizontal, system: Server,
};

/** The menu entry that stands for an address. A workspace belongs to the list it was opened from. */
function menuEntry(pathname: string, search: string, signedIn: boolean) {
  const page = pathname.replace(/(.)\/$/, "$1");
  if (page.startsWith("/admin/tenants/")) return "/admin/tenants";
  if (page !== "/account") return page;
  const tab = new URLSearchParams(search).get("tab") ?? "";
  return `/account?tab=${signedIn && ["tokens", "connections"].includes(tab) ? tab : "uploads"}`;
}

/** The settings menu around an account, workspace or administration page. */
export function SettingsShell({ account: { user, isAdmin }, packageJobs, claimRevision = 0, children }: {
  account: BrowserAccount & { loading?: boolean };
  packageJobs?: PackageJobsModel;
  claimRevision?: number;
  children: ReactNode;
}) {
  const { t, json } = useUi();
  const { pathname, search } = useLocation();
  const managed = useAccountLookup(user?.id, useCallback(async () => {
    const { tenants } = await json<{ tenants: { id: string; role: string; disabledAt: number | null }[] }>("/api/tenants");
    return tenants.some(({ id, role, disabledAt }) => role === "admin" && !disabledAt && id !== "anonymous");
  }, [json]));
  const unclaimed = useAccountLookup(user ? `${user.id}:${claimRevision}` : undefined, useCallback(async () => {
    const { sites } = await json<{ sites: unknown[] }>("/api/me/adopt");
    return sites.length;
  }, [json]));

  const current = menuEntry(pathname, search, !!user), manages = !!managed.value && !isAdmin;
  /** `shown` is for entries that not everyone has. The page someone is on always has its entry. */
  const entry = (href: string, label: string, Icon: LucideIcon, { shown = true, trailing }: { shown?: boolean; trailing?: ReactNode } = {}) =>
    (shown || current === href) && <NavItem key={href} href={href} icon={<Icon />} trailing={trailing} aria-current={current === href ? "page" : undefined}>{label}</NavItem>;
  const failure = (key: string, lookup: typeof managed | typeof unclaimed, message: string, retry: string) => user && lookup.status === "error" &&
    <div className="settings-notice" data-account-lookup={key} role="alert">
      <Banner tone="warning" actions={<Button size="sm" aria-label={retry} onClick={lookup.retry}>{t("Try again")}</Button>}>{message}</Banner>
    </div>;
  const workspace = user && [entry("/tenants", t("Tenant settings"), Building2, { shown: manages }), entry("/authorization", t("Authorization"), Lock, { shown: manages })];

  const menu = <>
    <NavItem href="/" icon={<ArrowLeft />}>{t("Back to sites")}</NavItem>
    {(user || !isAdmin) && <SettingsNavGroup heading={t("Account")}>
      {entry("/account?tab=uploads", t("Upload tasks"), Upload, { trailing: packageJobs && <PackageTaskBadge model={packageJobs} /> })}
      {user && <>
        {entry("/account?tab=tokens", t("Publish tokens"), KeyRound)}
        {entry("/account?tab=connections", t("Connected applications"), Plug)}
        {entry("/me/sharing", t("Sharing preferences"), Link2)}
        {entry("/me/claim", t("Add browser-created artifacts to my account"), FolderInput, { shown: !!unclaimed.value,
          trailing: !!unclaimed.value && <Count title={t("{n} artifacts available", { n: unclaimed.value })}>{unclaimed.value}</Count> })}
      </>}
    </SettingsNavGroup>}
    {workspace && workspace.some(Boolean) && <SettingsNavGroup heading={t("Organization")}>{workspace}</SettingsNavGroup>}
    {isAdmin && <SettingsNavGroup heading={t("Administration")}>{adminNav.map(({ href, view, label }) => entry(href, t(label), ADMIN_ICONS[view]))}</SettingsNavGroup>}
  </>;
  return <ConfirmProvider><LucideProvider>
    <SettingsLayout label={t("Settings")} sidebar={menu}>
      {!isAdmin && failure("tenants", managed, t("Could not load tenant settings access."), t("Retry tenant settings access"))}
      {failure("claims", unclaimed, t("Could not check for unclaimed artifacts."), t("Retry checking unclaimed artifacts"))}
      {children}
    </SettingsLayout>
  </LucideProvider></ConfirmProvider>;
}
