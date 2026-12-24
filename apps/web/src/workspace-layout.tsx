import { useEffect, type ReactNode } from "react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useRevalidator, useLocation } from "react-router";
import { cn } from "@reslope/ui/cn";
import { ButtonLink, Tile, touchLink } from "@reslope/ui/design";
import { notifyAuthChange } from "@reslope/ui/account/session-change";
import { ThemeToggle } from "@reslope/ui/theme";
import { useUi } from "@reslope/ui/runtime";
import AccountButton from "@reslope/ui/account-button";
import NotificationBell from "@reslope/ui/notifications";
import { useWorkspaceAccount } from "./use-workspace-account";

/** The bell in a top bar is as tall as the other small buttons there. */
export const bellSize = "[&_.notification-bell]:size-7 [&_.notification-bell]:min-h-7 [&_.notification-bell_svg]:size-4";

export function WorkspaceAccountButton({ account, hasSessionHint, refreshAuth }: {
  account: BrowserAccount & { loading?: boolean; error?: boolean };
  hasSessionHint?: boolean; refreshAuth?: () => void;
}) {
  const { path, json, Link } = useUi();
  const location = useLocation();
  const { revalidate } = useRevalidator();
  const loginHref = (returnTo?: string, switchAccount = false) => {
    const target = returnTo ?? path(location.pathname + location.search + location.hash);
    const query = new URLSearchParams({ return_to: target });
    if (switchAccount) query.set("switch_account", "1");
    return path("/api/auth/login?" + query);
  };
  async function logoutAuth() {
    const result = await json<{ ok: boolean }>("/api/v1/auth/logout", { method: "POST" });
    if (!result.ok) throw new Error("Sign-out failed");
    notifyAuthChange();
  }
  return <AccountButton variant="avatar" path={location.pathname} account={account} configured={account.oidcEnabled}
          hasSessionHint={hasSessionHint ?? Boolean(account.user)} loginHref={loginHref} refreshAuth={refreshAuth ?? revalidate}
          logoutAuth={logoutAuth}
          Link={Link} />;
}

const column = "mx-auto w-[calc(100%-36px)] sm:w-[calc(100%-48px)] lg:w-[min(1200px,calc(100%-72px))]";
const quietLink = "px-[7px] text-muted-foreground aria-[current=page]:bg-(--color-bg-active) aria-[current=page]:text-foreground";

export function WorkspaceLayout({ account, children, section, headerCenter, hasSessionHint, refreshAuth }: {
  account: BrowserAccount & { loading?: boolean; error?: boolean }; section?: "admin"; headerCenter?: ReactNode;
  hasSessionHint?: boolean; refreshAuth?: () => void; children: ReactNode;
}) {
  const { path, t, siteName } = useUi();
  const location = useLocation();
  const admin = section === "admin";
  const guide = location.pathname.startsWith("/for-agents");
  return <div className="flex min-h-dvh flex-col bg-background text-foreground">
    <header className={cn(
      "site-header sticky top-0 z-(--layer-overlay) grid h-(--workspace-header-height) grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5",
      "border-b border-border bg-(--glass) ps-1.5 pe-2 [backdrop-filter:var(--blur)] sm:gap-3 sm:px-3.5",
    )}>
      <div className="flex min-w-0 items-center gap-2">
        <a className={cn(touchLink, "flex items-center gap-1.5 text-base font-medium tracking-(--tracking-tight) whitespace-nowrap text-foreground no-underline sm:text-sm")}
          href={path("/")} aria-label={t("{siteName} home", { siteName })}><Tile /><span className="max-sm:hidden">{siteName}</span></a>
        {admin && <span className="header-section border-s border-border ps-2 text-base/6 text-muted-foreground sm:text-sm/5.5">{t("Administration")}</span>}
      </div>
      <div className="flex min-w-0 items-center justify-center">{headerCenter}</div>
      <div className={cn("flex flex-none items-center gap-1", bellSize)}>
        {!admin && <nav className="shell-quiet-nav me-1 inline-flex items-center gap-0.5" aria-label={t("Navigation")}>
          <ButtonLink variant="ghost" size="sm" className={quietLink} aria-current={guide ? "page" : undefined} href={path("/for-agents")}>{t("Setup")}</ButtonLink>
          {account.isAdmin && <ButtonLink variant="ghost" size="sm" className={cn(quietLink, "max-lg:hidden")} href={path("/admin")}>{t("Admin")}</ButtonLink>}
        </nav>}
        <ThemeToggle />
        <NotificationBell key={account.user?.id} signedIn={Boolean(account.user)} />
        <WorkspaceAccountButton account={account} hasSessionHint={hasSessionHint} refreshAuth={refreshAuth} />
      </div>
    </header>
    <main className={cn(column, "min-h-[60vh] flex-[1_0_auto]", admin && "page-admin [&_h1]:text-3xl")} id="main" tabIndex={-1}>
      {children}
    </main>
    <footer className={cn(column, "page-footer mt-12 mb-6 flex items-center justify-between gap-5 pt-[17px] text-[13px]/[18px] text-muted-foreground sm:text-xs")}>
      <span>{siteName}</span>
      <a className={cn(touchLink, "no-underline underline-offset-5 hover:text-foreground hover:underline")} href={path("/for-agents")}>{t("Help & docs")}</a>
    </footer>
  </div>;
}

export function PublicWorkspace({ signInEnabled, landing, children }: {
  signInEnabled: boolean; landing: boolean; children: ReactNode;
}) {
  const { account, refreshAuth } = useWorkspaceAccount(signInEnabled);
  useEffect(() => {
    if (landing && account.user) window.location.reload();
  }, [account.user, landing]);
  return <WorkspaceLayout account={account} refreshAuth={refreshAuth}>{children}</WorkspaceLayout>;
}
