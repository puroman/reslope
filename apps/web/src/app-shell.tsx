import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Inbox, Search, Settings } from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { cn } from "@reslope/ui/cn";
import { Button, ButtonLink, Count, Dot, NavItem, panelSurface, Tooltip } from "@reslope/ui/design";
import { headClass } from "@reslope/ui/feed/classes";
import { ConnectAgent } from "@reslope/ui/guide/connect-agent";
import { useUi } from "@reslope/ui/runtime";
import { useInboxBadge, type InboxBadge } from "@reslope/ui/inbox/badge";
import { RouterLink } from "./router-link";
import { SidebarBrand, SidebarToggle, type Rail } from "./sidebar-controls";
import { WorkspaceAccountButton } from "./workspace-account-button";

type Shell = {
  rail: Rail;
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  hasSessionHint?: boolean;
  refreshAuth?: () => void;
};
const ShellContext = createContext<Shell & { notifications: InboxBadge } | null>(null);
const RAIL_INIT_SCRIPT = `(function(){try{var h=document.documentElement;if(localStorage.getItem("reslope:rail-collapsed")==="1")h.setAttribute("data-rail-pref","closed");var v=localStorage.getItem("reslope:view");if(localStorage.getItem("reslope:views")||v&&v!=="grid"&&v!=="small")h.setAttribute("data-view-pref","")}catch(e){}})()`;
/* The sidebar and the page lie side by side with one line between them.
   Up to the `lg` breakpoint the sidebar is a see-through drawer over the panel, which then fills the screen. In the desktop app it has no fill at
   all: what shows there is the window, whose material on macOS lets the desk through. */
const shellClass = cn(
  "app-shell group/shell relative grid h-dvh grid-cols-[244px_minmax(0,1fr)] text-foreground",
  import.meta.env.VITE_DESKTOP ? "bg-transparent [--head:--spacing(11)]" : "bg-muted [--head:--spacing(13)] max-sm:[--head:--spacing(14)]",
  "rail-closed:grid-cols-[0_minmax(0,1fr)] max-lg:grid-cols-[0_minmax(0,1fr)]",
  /* A remembered layout is not known to the server, so its first grid stays hidden. */
  "[html[data-view-pref]_&_.lib-results:not([data-ready])]:invisible",
);
const sideClass = cn(
  "flex min-h-0 flex-col border-e border-border px-2 pt-1.5 outline-none lg:rail-closed:invisible",
  "max-lg:fixed max-lg:inset-y-0 max-lg:start-0 max-lg:z-[calc(var(--layer-overlay)+2)] max-lg:w-66 max-sm:w-76 max-lg:max-w-[calc(100vw_-_--spacing(12))] max-lg:shadow-(--shadow-lg)",
  // Closing keeps it visible to the end. Opening shows it at once, because nothing in a hidden element can take the keyboard.
  "max-lg:transition-[translate] max-lg:group-not-data-drawer/shell:transition-[translate,visibility] max-lg:duration-(--duration-slow) max-lg:ease-out max-lg:motion-reduce:transition-none",
  "max-lg:group-not-data-drawer/shell:invisible max-lg:group-not-data-drawer/shell:-translate-x-full",
);
/** Only this scrolls, between the first row and the buttons of a phone, which have no fill to hide what would pass behind them. It fades out in the space at its ends. */
const sideScrollClass = "app-side-scroll -mx-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto px-2 py-2 [mask-image:linear-gradient(transparent,#000_8px,#000_calc(100%-8px),transparent)]";
/** The sizes of the phone app. */
const phoneClass = cn(
  "px-3 pt-3 pb-0",
  "[&_.ds-nav-item]:min-h-13 [&_.ds-nav-item]:gap-4 [&_.ds-nav-item]:rounded-2xl [&_.ds-nav-item]:px-3 [&_.ds-nav-item]:text-xl [&_.ds-nav-item]:font-medium [&_.ds-nav-item]:text-foreground",
  "[&_.ds-nav-item_svg]:size-6 [&_.artifact-icon]:size-7 [&_.ds-nav-icon]:min-w-7",
  "[&_[id=feed-pins]_.ds-nav-item]:min-h-12 [&_[id=feed-pins]_.ds-nav-item]:gap-3 [&_[id=feed-pins]_.ds-nav-item]:text-lg",
);
const panelClass = cn(
  "app-panel relative col-start-2 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background focus-visible:outline-none",
  "[&>.app-head]:-order-2",
  /* What scrolls passes under the head. A head that large text makes taller keeps the rest of its height, so it never covers the start. */
  "[&:not(:has(>.app-search))>.app-head+.app-scroll]:mt-[calc(var(--head)*-1)] [&:not(:has(>.app-search))>.app-head+.app-scroll]:pt-(--head) [&>.app-scroll]:scroll-pt-(--head)",
  "motion-safe:[&>:is(.app-head,.app-scroll)]:animate-fade-in",
);
/** The button of the sidebar: at the right end of its first row, and at the start of the bar while the sidebar is closed. A drawer brings it along. */
const toggleClass = cn("app-toggle absolute start-2 top-0 z-[calc(var(--layer-header)+1)] flex h-(--head) items-center sm:start-4.5 lg:start-52 lg:rail-closed:start-3",
  "max-lg:in-data-drawer:z-[calc(var(--layer-overlay)+3)] max-lg:in-data-drawer:h-22 max-sm:in-data-drawer:start-[calc(min(--spacing(76),100vw_-_--spacing(12))_-_--spacing(11))] sm:max-lg:in-data-drawer:start-55",
  "max-lg:transition-[inset-inline-start,height] max-lg:duration-(--duration-slow) max-lg:ease-out motion-reduce:transition-none");
/** The room that the bar of the page leaves for it. */
const headStart = import.meta.env.VITE_DESKTOP ? "" : "max-sm:ps-12.5 sm:ps-14 lg:ps-6 lg:rail-closed:ps-12.5";
export function useShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("This belongs inside AppShell");
  return shell;
}

/** What stands in the sidebar needs to know, wherever that sidebar is. */
export function ShellProvider({ children, ...shell }: Shell & { children: ReactNode }) {
  const notifications = useInboxBadge(Boolean(shell.account.user));
  return <ShellContext.Provider value={{ ...shell, notifications }}>{children}</ShellContext.Provider>;
}

const Toggle = () => { const { rail, notifications } = useShell(); return <SidebarToggle rail={rail} notifications={notifications} />; };

/** The sidebar from its first row to its last. */
export function SideBody({ search, children }: { search?: ReactNode; children: ReactNode }) {
  const { t, path } = useUi(), { pathname } = useLocation(), { rail, account, hasSessionHint } = useShell();
  const settings = Boolean(account.user) || !account.oidcEnabled || Boolean(account.loading && hasSessionHint);
  return <>
    <SidebarBrand rail={rail} account={account} />
    <div className={cn(sideScrollClass, rail.phone && "-mx-3 px-3")}>
      {!rail.phone && search && <div className="mb-2">{search}</div>}
      {children}
      <nav className="app-side-foot mt-auto grid gap-0.5 pt-4" aria-label={t("Navigation")}>
        <ConnectAgent place="sidebar" current={pathname.startsWith("/for-agents")} />
        {!rail.phone && settings && <NavItem href="/account" icon={<Settings />} aria-current={pathname === "/account" ? "page" : undefined}>{t("Settings")}</NavItem>}
      </nav>
    </div>
    {rail.phone && (search || settings) && <div className="app-side-tools flex flex-none items-center justify-between gap-4 px-2 pt-3 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
      {search && <Button variant="primary" className="min-h-12 rounded-full px-5 text-base sm:min-h-12 sm:text-base" onClick={() => rail.openSearch()}><Search aria-hidden="true" />{t("Search")}</Button>}
      {settings && <ButtonLink href={path("/account")} iconOnly aria-label={t("Settings")} className="ms-auto size-12 rounded-full sm:size-12"><Settings aria-hidden="true" /></ButtonLink>}
    </div>}
  </>;
}

export function AppShell({ rail, account, hasSessionHint, refreshAuth, side, search, children }: Shell & {
  side: ReactNode;
  search?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useUi();
  useEffect(() => { for (const mark of ["data-rail-pref", "data-view-pref"]) document.documentElement.removeAttribute(mark); }, []);
  return <ShellProvider rail={rail} account={account} hasSessionHint={hasSessionHint} refreshAuth={refreshAuth}>
    {/* Before first paint, apply the remembered rail state so a collapsed rail never opens and then closes. The desktop app has no HTML to correct. */}
    {!import.meta.env.VITE_DESKTOP && <script dangerouslySetInnerHTML={{ __html: RAIL_INIT_SCRIPT }} />}
    <div className={shellClass} data-rail={rail.railCollapsed ? "closed" : "open"} data-drawer={rail.mobileRailOpen || undefined} suppressHydrationWarning>
      {/* Both are above what stays on the page, such as the progress of an upload. */}
      {rail.drawer && <div className="fixed inset-0 z-[calc(var(--layer-overlay)+1)] bg-(--color-scrim)" onClick={() => rail.setMobileRailOpen(false)} aria-hidden="true" />}
      {!import.meta.env.VITE_DESKTOP && <div className={toggleClass}><Toggle /></div>}
      <aside data-on-canvas={rail.narrow || import.meta.env.VITE_DESKTOP || undefined} className={cn(sideClass, rail.narrow && panelSurface, rail.phone && phoneClass, import.meta.env.VITE_DESKTOP && "pt-23 max-lg:w-61")} id="feed-filters" aria-label={t("Filters")} tabIndex={-1} inert={!rail.expanded}>
        <SideBody search={search}>{side}</SideBody>
      </aside>
      <main className={panelClass} id="main" tabIndex={-1} inert={rail.drawer}>
        {/* Below the head, but not part of it: each list of results brings a new head, and the field must keep the keyboard. */}
        {rail.phone && rail.searching && search && <div className="app-search -order-1 flex-none px-4 pt-3" onBlur={({ currentTarget, relatedTarget }) => {
          if (!currentTarget.contains(relatedTarget) && !rail.searchInputRef.current?.value) rail.closeSearch();
        }}>{search}</div>}
        {children}
      </main>
    </div>
  </ShellProvider>;
}

export function AccountCluster({ account, hasSessionHint, refreshAuth, notifications }: Pick<Shell, "account" | "hasSessionHint" | "refreshAuth"> & { notifications: InboxBadge }) {
  const { t } = useUi(), { unread } = notifications;
  return <div className="app-account flex flex-none items-center gap-1 pointer-coarse:gap-(--space-2) pointer-coarse:[&_.app-inbox]:mx-(--space-2)">
    {/* The inbox arrives with the account: hold its place so the head never shifts. */}
    <span className="inline-flex data-reserved:min-w-7 pointer-coarse:data-reserved:min-w-11" data-reserved={account.loading || undefined}>
      {notifications.signedIn && <Tooltip label={t("Inbox")}><ButtonLink component={RouterLink} href="/inbox" variant="ghost" size="sm" iconOnly className="app-inbox relative" aria-label={t(unread ? "Inbox, some unread" : "Inbox")}>
        <Inbox aria-hidden="true" />{unread && <span className="absolute end-1 top-1 flex"><Dot /></span>}
      </ButtonLink></Tooltip>}
    </span>
    {/* The desktop app has the account in its own mark, at the start of the bar. */}
    {!(import.meta.env.VITE_DESKTOP && account.user) && <WorkspaceAccountButton account={account} hasSessionHint={hasSessionHint} refreshAuth={refreshAuth} />}
  </div>;
}

/** Under a finger the buttons after the title stand 44px apart, so that none takes a press meant for the next. */
const apart = "pointer-coarse:[&>.ds-button]:mx-(--space-1) pointer-coarse:sm:[&>.ds-button]:mx-(--space-2)";

export function AppHead({ title, count, menu, actions }: { title: ReactNode; count?: ReactNode; menu?: ReactNode; actions?: ReactNode }) {
  const { rail, ...account } = useShell(), { user, loading } = account.account;
  // The sidebar has the notifications and the account, open or closed.
  const covered = Boolean(user || loading && account.hasSessionHint);
  return <header className={cn(headClass, "flex min-h-(--head) flex-none flex-wrap items-center gap-1 px-6 py-1 max-sm:px-2", headStart, import.meta.env.VITE_DESKTOP && !rail.expanded && "ps-(--window-start) max-sm:ps-(--window-start)")}>
    {/* Large text leaves no room for the title, and the buttons go below it. */}
    <div className="flex min-w-0 flex-[1_1_5.5rem] items-center gap-1">
      <h1 className="app-heading m-0 truncate text-title font-semibold focus-visible:outline-none sm:text-base" tabIndex={-1}>{title}</h1>
      {count}
      {menu && <span className={cn("contents", apart)}>{menu}</span>}
    </div>
    <div className={cn("ms-auto flex max-w-full flex-wrap items-center justify-end gap-(--space-1)", apart)}>
      {actions}
      {!covered && <AccountCluster {...account} />}
    </div>
  </header>;
}

export function ResultCount({ children, ...props }: { children: ReactNode; "data-feed-scope"?: string; "data-result-count"?: number }) {
  return <span className="ms-1 max-sm:hidden"><Count {...props} aria-live="polite">{children}</Count></span>;
}
