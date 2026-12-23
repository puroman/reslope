import { createContext, useContext, useEffect, type ReactNode } from "react";
import { Link } from "react-router";
import { Compass, Info, Link2, PanelLeft, Search, ShieldCheck } from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { cn } from "@reslope/ui/cn";
import { Button, Count, NavItem, Tile, Tooltip } from "@reslope/ui/design";
import { ThemeToggle } from "@reslope/ui/theme";
import { useUi } from "@reslope/ui/runtime";
import NotificationBell from "@reslope/ui/notifications";
import type { useFeedRail } from "@reslope/ui/feed/rail-header";
import { bellSize, WorkspaceAccountButton } from "./workspace-layout";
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
/* The sidebar sits on the muted surface and the page in one inset panel.
   Up to 1024px the sidebar is a drawer over the panel, which then fills the screen. */
const shellClass = cn(
  "app-shell group/shell grid h-dvh grid-cols-[244px_minmax(0,1fr)] bg-muted text-foreground",
  "rail-closed:grid-cols-[0_minmax(0,1fr)] max-lg:grid-cols-[0_minmax(0,1fr)]",
  /* A remembered feed or list view is not known to the server, so its first grid stays hidden. */
  "[html[data-view-pref]_&_.lib-results:not([data-ready])]:invisible",
);
const sideClass = cn(
  "flex min-h-0 flex-col gap-0.5 overflow-auto px-2 pt-2 pb-3 lg:rail-closed:invisible",
  "max-lg:fixed max-lg:inset-y-0 max-lg:start-0 max-lg:z-(--layer-overlay) max-lg:w-66 max-lg:bg-muted max-lg:shadow-(--shadow-lg)",
  "max-lg:transition-[translate,visibility] max-lg:duration-(--duration-slow) max-lg:ease-out max-lg:motion-reduce:transition-none",
  "max-lg:group-not-data-drawer/shell:invisible max-lg:group-not-data-drawer/shell:-translate-x-full",
);
const panelClass = cn(
  "app-panel relative col-start-2 my-2 me-2 grid min-h-0 grid-cols-[minmax(0,1fr)_auto_auto] grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden",
  "rounded-xl border border-border bg-background shadow-(--shadow-xs) focus-visible:outline-none lg:rail-closed:ms-2",
  "max-lg:m-0 max-lg:rounded-none max-lg:border-0 max-lg:shadow-none",
  "[&>.app-toolbar]:col-span-full [&>.app-toolbar]:row-start-2 [&>.app-scroll]:col-span-full [&>.app-scroll]:row-start-3",
  "motion-safe:[&>:is(.app-head,.app-toolbar,.app-scroll)]:animate-fade-in",
);
/* The uploader stays in the panel across page and sidebar changes. With the sidebar open it is drawn beside
   the site name, otherwise it shares the head's grid track. On a phone it is a floating button. */
const uploadSlotClass = cn(
  "z-[calc(var(--layer-header)+1)] col-start-2 row-start-1 flex self-center border-b border-transparent px-1",
  "lg:rail-open:fixed lg:rail-open:start-46 lg:rail-open:top-2.5 lg:rail-open:border-0 lg:rail-open:px-0",
  "max-sm:absolute max-sm:z-auto max-sm:border-0 max-sm:p-0",
);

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
    <div className={shellClass} data-rail={rail.railCollapsed ? "closed" : "open"} data-drawer={rail.mobileRailOpen || undefined} suppressHydrationWarning>
      {rail.narrow && rail.mobileRailOpen && <div className="fixed inset-0 z-[calc(var(--layer-overlay)-1)] bg-(--color-scrim)" onClick={() => rail.setMobileRailOpen(false)} aria-hidden="true" />}
      <aside className={sideClass} id="feed-filters" aria-label={t("Filters")} inert={!rail.expanded}>
        <div className={cn("mb-2 flex items-center gap-1", upload && "lg:rail-open:pe-14")}>
          <Link className="app-brand flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-base font-medium text-foreground no-underline hover:bg-accent sm:h-8 sm:text-sm"
            to="/" aria-label={t("{siteName} home", { siteName })} onClick={() => rail.setMobileRailOpen(false)}>
            <Tile /><span className="truncate">{siteName}</span>
          </Link>
        </div>
        {side}
        <nav className="app-side-foot mt-auto grid gap-0.5 pt-4" aria-label={t("Navigation")}>
          <NavItem href={path("/explore")} icon={<Compass />} aria-current={current === "explore" ? "page" : undefined}>{t("Explore")}</NavItem>
          <NavItem href={path("/for-agents")} icon={<Link2 />}>{t("Setup")}</NavItem>
          {account.isAdmin && <NavItem href={path("/admin")} icon={<ShieldCheck />}>{t("Admin")}</NavItem>}
          <NavItem href={path("/for-agents")} icon={<Info />}>{t("Help & docs")}</NavItem>
        </nav>
      </aside>
      <main className={panelClass} id="main" tabIndex={-1}>
        {upload && <div className={uploadSlotClass}>{upload}</div>}
        {children}
      </main>
    </div>
  </ShellContext.Provider>;
}

export function AccountCluster({ account, hasSessionHint, refreshAuth }: Pick<Shell, "account" | "hasSessionHint" | "refreshAuth">) {
  return <div className="app-account group/account col-start-3 flex flex-none items-center gap-1">
    {/* On a phone the account menu has the theme and the notifications. */}
    <div className="contents max-sm:group-has-[.is-loading,.avatar]/account:hidden">
      <ThemeToggle />
      {/* The bell arrives with the account: hold its place so the head never shifts. */}
      <span className={cn("inline-flex data-reserved:min-w-7", bellSize)} data-reserved={account.loading || undefined}>
        <NotificationBell key={account.user?.id} signedIn={Boolean(account.user)} />
      </span>
    </div>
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
  return <header className="app-head relative z-(--layer-header) col-span-full row-start-1 grid min-h-11 grid-cols-subgrid items-center gap-x-2 border-b border-border bg-(--glass) px-3 [backdrop-filter:var(--blur)] sm:ps-4">
    <div className="flex min-w-0 items-center gap-2">
      <Tooltip label={label} shortcut="⌘\">
        <Button variant="ghost" size="sm" iconOnly aria-label={label} aria-expanded={rail.expanded} aria-controls="feed-filters"
          pressed={rail.narrow ? undefined : rail.expanded} onClick={rail.toggleRail}><PanelLeft aria-hidden="true" /></Button>
      </Tooltip>
      <div className="app-title flex min-w-0 items-center gap-1.5 text-base font-medium max-sm:overflow-hidden sm:text-sm">
        {crumb && <><span className="font-normal whitespace-nowrap text-muted-foreground max-sm:hidden">{crumb}</span><span className="text-(--color-text-disabled) max-sm:hidden" aria-hidden="true">/</span></>}
        <h1 className="app-heading m-0 truncate text-base font-medium focus-visible:outline-none sm:text-sm" tabIndex={-1}>{title}</h1>
        {count}
      </div>
      <span className="flex-1" />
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
