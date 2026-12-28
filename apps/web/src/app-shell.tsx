import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Settings } from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { cn } from "@reslope/ui/cn";
import { Count, NavItem } from "@reslope/ui/design";
import { ConnectAgent } from "@reslope/ui/guide/connect-agent";
import { useUi } from "@reslope/ui/runtime";
import NotificationBell from "@reslope/ui/notifications";
import { SidebarBrand, SidebarToggle, type Rail } from "./sidebar-controls";
import { WorkspaceAccountButton } from "./workspace-account-button";

type Shell = {
  rail: Rail;
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  hasSessionHint?: boolean;
  refreshAuth?: () => void;
};
const ShellContext = createContext<Shell | null>(null);
const RAIL_INIT_SCRIPT = `(function(){try{var h=document.documentElement;if(localStorage.getItem("reslope:rail-collapsed")==="1")h.setAttribute("data-rail-pref","closed");var v=localStorage.getItem("reslope:view");if(v==="list")h.setAttribute("data-view-pref",v)}catch(e){}})()`;
/* The sidebar sits on the muted surface and the page in one inset panel.
   Up to the `lg` breakpoint the sidebar is a drawer over the panel, which then fills the screen. */
const shellClass = cn(
  "app-shell group/shell grid h-dvh grid-cols-[244px_minmax(0,1fr)] bg-muted text-foreground",
  "rail-closed:grid-cols-[0_minmax(0,1fr)] max-lg:grid-cols-[0_minmax(0,1fr)]",
  /* A remembered list view is not known to the server, so its first grid stays hidden. */
  "[html[data-view-pref]_&_.lib-results:not([data-ready])]:invisible",
);
const sideClass = cn(
  "flex min-h-0 flex-col gap-0.5 overflow-auto px-2 pt-2 pb-3 outline-none lg:rail-closed:invisible",
  "max-lg:fixed max-lg:inset-y-0 max-lg:start-0 max-lg:z-[calc(var(--layer-overlay)+2)] max-lg:w-66 max-lg:max-w-[calc(100vw-3rem)] max-lg:bg-muted max-lg:shadow-(--shadow-lg)",
  // Closing keeps it visible to the end. Opening shows it at once, because nothing in a hidden element can take the keyboard.
  "max-lg:transition-[translate] max-lg:group-not-data-drawer/shell:transition-[translate,visibility] max-lg:duration-(--duration-slow) max-lg:ease-out max-lg:motion-reduce:transition-none",
  "max-lg:group-not-data-drawer/shell:invisible max-lg:group-not-data-drawer/shell:-translate-x-full",
);
const panelClass = cn(
  "app-panel relative col-start-2 my-2 me-2 flex min-h-0 min-w-0 flex-col overflow-hidden",
  "rounded-xl border border-border bg-background shadow-(--shadow-xs) focus-visible:outline-none lg:rail-closed:ms-2",
  "max-lg:m-0 max-lg:rounded-none max-lg:border-0 max-lg:shadow-none",
  "motion-safe:[&>:is(.app-head,.app-scroll)]:animate-fade-in",
);
/** The bell in the top bar is as tall as the other small buttons there. */
const bellSize = "[&_.notification-bell]:size-7 [&_.notification-bell]:min-h-7 [&_.notification-bell_svg]:size-4";
function useShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("AppHead belongs inside AppShell");
  return shell;
}

export function AppShell({ rail, account, hasSessionHint, refreshAuth, side, children }: Shell & {
  side: ReactNode;
  children: ReactNode;
}) {
  const { t } = useUi();
  const { pathname } = useLocation();
  useEffect(() => { for (const mark of ["data-rail-pref", "data-view-pref"]) document.documentElement.removeAttribute(mark); }, []);
  return <ShellContext.Provider value={{ rail, account, hasSessionHint, refreshAuth }}>
    {/* Before first paint, apply the remembered rail state so a collapsed rail never opens and then closes. The desktop app has no HTML to correct. */}
    {!import.meta.env.VITE_DESKTOP && <script dangerouslySetInnerHTML={{ __html: RAIL_INIT_SCRIPT }} />}
    <div className={shellClass} data-rail={rail.railCollapsed ? "closed" : "open"} data-drawer={rail.mobileRailOpen || undefined} suppressHydrationWarning>
      {/* Both are above what stays on the page, such as the progress of an upload. */}
      {rail.drawer && <div className="fixed inset-0 z-[calc(var(--layer-overlay)+1)] bg-(--color-scrim)" onClick={() => rail.setMobileRailOpen(false)} aria-hidden="true" />}
      <aside className={sideClass} id="feed-filters" aria-label={t("Filters")} tabIndex={-1} inert={!rail.expanded}>
        <SidebarBrand rail={rail} />
        {side}
        <nav className="app-side-foot mt-auto grid gap-0.5 pt-4" aria-label={t("Navigation")}>
          {/* Everyone else finds it in the menu under their picture. */}
          {!account.loading && !account.user && !account.oidcEnabled &&
            <NavItem href="/account" icon={<Settings />} aria-current={pathname === "/account" ? "page" : undefined}>{t("Settings")}</NavItem>}
          <ConnectAgent place="sidebar" current={pathname.startsWith("/for-agents")} />
        </nav>
      </aside>
      <main className={panelClass} id="main" tabIndex={-1} inert={rail.drawer}>
        {children}
      </main>
    </div>
  </ShellContext.Provider>;
}

export function AccountCluster({ account, hasSessionHint, refreshAuth }: Pick<Shell, "account" | "hasSessionHint" | "refreshAuth">) {
  return <div className="app-account flex flex-none items-center gap-1 pointer-coarse:gap-[8px] pointer-coarse:[&_.notification-bell]:mx-[8px]">
    {/* The bell arrives with the account: hold its place so the head never shifts. */}
    <span className={cn("inline-flex data-reserved:min-w-7 pointer-coarse:data-reserved:min-w-11", bellSize)} data-reserved={account.loading || undefined}>
      <NotificationBell key={account.user?.id} signedIn={Boolean(account.user)} />
    </span>
    <WorkspaceAccountButton account={account} hasSessionHint={hasSessionHint} refreshAuth={refreshAuth} />
  </div>;
}

/** Under a finger the buttons after the title stand 44px apart, so that none takes a press meant for the next. */
const apart = "pointer-coarse:[&>.ds-button]:mx-[4px] pointer-coarse:sm:[&>.ds-button]:mx-[8px]";

export function AppHead({ title, count, menu, actions }: { title: ReactNode; count?: ReactNode; menu?: ReactNode; actions?: ReactNode }) {
  const { rail, ...account } = useShell();
  return <header className="app-head relative z-(--layer-header) flex min-h-13 flex-none flex-wrap items-center gap-1 px-3 py-1 max-sm:min-h-14 max-sm:px-2">
    {/* Large text leaves no room for the title, and the buttons go below it. */}
    <div className="flex min-w-0 flex-[1_1_5.5rem] items-center gap-1">
      <SidebarToggle rail={rail} />
      <h1 className="app-heading m-0 ms-1.5 truncate text-[17px]/6 font-semibold focus-visible:outline-none sm:text-base" tabIndex={-1}>{title}</h1>
      {count}
      {menu && <span className={cn("contents", apart)}>{menu}</span>}
    </div>
    <div className={cn("ms-auto flex max-w-full flex-wrap items-center justify-end gap-[4px]", apart)}>
      {actions}
      <AccountCluster {...account} />
    </div>
  </header>;
}

export function ResultCount({ children, ...props }: { children: ReactNode; "data-feed-scope"?: string; "data-result-count"?: number }) {
  return <span className="ms-1 max-sm:hidden"><Count {...props} aria-live="polite">{children}</Count></span>;
}
