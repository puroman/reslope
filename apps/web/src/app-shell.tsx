import { createContext, useContext, useEffect, type ReactNode } from "react";
import { Link } from "react-router";
import { Compass, Info, Link2, PanelLeft, Search, ShieldCheck } from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { Button, Count, NavItem, Tile, Tooltip } from "@reslope/ui/design";
import { ThemeToggle } from "@reslope/ui/theme";
import { useUi } from "@reslope/ui/runtime";
import NotificationBell from "@reslope/ui/notifications";
import type { useFeedRail } from "@reslope/ui/feed/rail-header";
import { WorkspaceAccountButton } from "./workspace-layout";
import "./app-shell.css";

type Rail = ReturnType<typeof useFeedRail>;
type Shell = {
  rail: Rail;
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  hasSessionHint?: boolean;
  refreshAuth?: () => void;
  searchable: boolean;
};
const ShellContext = createContext<Shell | null>(null);
const RAIL_INIT_SCRIPT = `(function(){try{var h=document.documentElement;if(localStorage.getItem("reslope:rail-collapsed")==="1")h.setAttribute("data-rail-pref","closed");var v=localStorage.getItem("reslope:view");if((v==="feed"||v==="list")&&!matchMedia("(max-width: 720px)").matches)h.setAttribute("data-view-pref",v)}catch(e){}})()`;
function useShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("AppHead belongs inside AppShell");
  return shell;
}

export function AppShell({ rail, account, hasSessionHint, refreshAuth, searchable, upload, side, current, children }: Shell & {
  current?: "explore";
  upload?: ReactNode;
  side: ReactNode;
  children: ReactNode;
}) {
  const { t, path, siteName } = useUi();
  useEffect(() => { for (const mark of ["data-rail-pref", "data-view-pref"]) document.documentElement.removeAttribute(mark); }, []);
  return <ShellContext.Provider value={{ rail, account, hasSessionHint, refreshAuth, searchable }}>
    {/* Before first paint, apply the remembered rail state so a collapsed rail never opens and then closes. */}
    <script dangerouslySetInnerHTML={{ __html: RAIL_INIT_SCRIPT }} />
    <div className="app-shell" data-rail={rail.railCollapsed ? "closed" : "open"} data-drawer={rail.mobileRailOpen || undefined} suppressHydrationWarning>
      {rail.narrow && rail.mobileRailOpen && <div className="app-scrim" onClick={() => rail.setMobileRailOpen(false)} aria-hidden="true" />}
      <aside className="app-side" id="feed-filters" aria-label={t("Filters")} inert={!rail.expanded}>
        <div className="app-ws">
          <Link className="app-brand" to="/" aria-label={t("{siteName} home", { siteName })} onClick={() => rail.setMobileRailOpen(false)}>
            <Tile /><span className="app-brand-name">{siteName}</span>
          </Link>
        </div>
        {side}
        <nav className="app-side-foot" aria-label={t("Navigation")}>
          <NavItem href={path("/explore")} icon={<Compass />} aria-current={current === "explore" ? "page" : undefined}>{t("Explore")}</NavItem>
          <NavItem href={path("/for-agents")} icon={<Link2 />}>{t("Setup")}</NavItem>
          {account.isAdmin && <NavItem href={path("/admin")} icon={<ShieldCheck />} className="nav-admin-desktop">{t("Admin")}</NavItem>}
          <NavItem href={path("/for-agents")} icon={<Info />}>{t("Help & docs")}</NavItem>
        </nav>
      </aside>
      <main className="app-panel" id="main" tabIndex={-1}>
        {upload && <div className="app-upload-slot">{upload}</div>}
        {children}
      </main>
    </div>
  </ShellContext.Provider>;
}

export function AccountCluster({ account, hasSessionHint, refreshAuth }: Pick<Shell, "account" | "hasSessionHint" | "refreshAuth">) {
  return <div className="app-account">
    <ThemeToggle />
    <span className="app-bell-slot" data-reserved={account.loading || undefined}>
      <NotificationBell key={account.user?.id} signedIn={Boolean(account.user)} />
    </span>
    <WorkspaceAccountButton account={account} hasSessionHint={hasSessionHint} refreshAuth={refreshAuth} />
  </div>;
}

export function AppHead({ title, crumb, count, actions }: {
  title: ReactNode;
  crumb?: string;
  count?: ReactNode;
  actions?: ReactNode;
}) {
  const { t } = useUi();
  const { rail, searchable, ...account } = useShell();
  const label = t("Toggle filters");
  return <header className="app-head">
    <div className="app-head-start">
      <Tooltip label={label} shortcut="⌘\">
        <Button variant="ghost" size="sm" iconOnly aria-label={label} aria-expanded={rail.expanded} aria-controls="feed-filters"
          pressed={rail.narrow ? undefined : rail.expanded} onClick={rail.toggleRail}><PanelLeft aria-hidden="true" /></Button>
      </Tooltip>
      <div className="app-title">
        {crumb && <><span className="app-crumb">{crumb}</span><span className="app-sep" aria-hidden="true">/</span></>}
        <h1 className="app-heading" tabIndex={-1}>{title}</h1>
        {count}
      </div>
      <span className="app-spacer" />
      {searchable && rail.narrow && <Button variant="ghost" size="sm" iconOnly aria-label={t("Search site titles")} onClick={rail.openSearch}>
        <Search aria-hidden="true" />
      </Button>}
      {actions}
    </div>
    <AccountCluster {...account} />
  </header>;
}

export function ResultCount({ children, ...props }: { children: ReactNode; "data-feed-scope"?: string; "data-result-count"?: number }) {
  return <Count {...props} aria-live="polite">{children}</Count>;
}
