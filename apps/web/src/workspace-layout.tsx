import "./workspace-layout.css";
import { useEffect, type ReactNode } from "react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useRevalidator, useLocation } from "react-router";
import { Tile } from "@reslope/ui/design";
import { notifyAuthChange } from "@reslope/ui/account/session-change";
import { ThemeToggle } from "@reslope/ui/theme";
import { useUi } from "@reslope/ui/runtime";
import AccountButton from "@reslope/ui/account-button";
import NotificationBell from "@reslope/ui/notifications";
import { useWorkspaceAccount } from "./use-workspace-account";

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
    const result = await json<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
    if (!result.ok) throw new Error("Sign-out failed");
    notifyAuthChange();
  }
  return <AccountButton variant="avatar" path={location.pathname} account={account} configured={account.oidcEnabled}
          hasSessionHint={hasSessionHint ?? Boolean(account.user)} loginHref={loginHref} refreshAuth={refreshAuth ?? revalidate}
          logoutAuth={logoutAuth}
          Link={Link} />;
}

export function WorkspaceLayout({ account, children, section, headerLeft, headerCenter, headerRight, fullBleed, hasSessionHint, refreshAuth }: {
  account: BrowserAccount & { loading?: boolean; error?: boolean }; section?: "admin"; headerLeft?: ReactNode; headerCenter?: ReactNode; headerRight?: ReactNode; fullBleed?: boolean;
  hasSessionHint?: boolean; refreshAuth?: () => void; children: ReactNode;
}) {
  const { path, t, siteName } = useUi();
  const location = useLocation();
  const admin = section === "admin";
  const guide = location.pathname.startsWith("/for-agents");
  return <div className={fullBleed ? "shell-root is-fullbleed" : "shell-root"}>
    <header className="site-header">
      <div className="header-left">{headerLeft}<a className="brand" href={path("/")} aria-label={t("{siteName} home", { siteName })}><span className="brand-wordmark"><Tile /><span className="brand-wordmark-text">{siteName}</span></span></a>{admin && <span className="header-section">{t("Administration")}</span>}</div>
      <div className="header-center">{headerCenter}</div>
      <div className="header-actions">
        {!admin && <nav className="shell-quiet-nav" aria-label={t("Navigation")}>
          <a className={guide ? "active" : undefined} aria-current={guide ? "page" : undefined} href={path("/for-agents")}>{t("Setup")}</a>
          {account.isAdmin && <a className="nav-admin-desktop" href={path("/admin")}>{t("Admin")}</a>}
        </nav>}
        {headerRight}
        <ThemeToggle />
        <NotificationBell key={account.user?.id} signedIn={Boolean(account.user)} />
        <WorkspaceAccountButton account={account} hasSessionHint={hasSessionHint} refreshAuth={refreshAuth} />
      </div>
    </header>
    <main className={`page-main${admin ? " page-admin" : ""}${fullBleed ? " page-fullbleed" : ""}`} id="main" tabIndex={-1}>
      {children}
    </main>
    {!fullBleed && <footer className="page-footer"><span>{siteName}</span><a href={path("/for-agents")}>{t("Help & docs")}</a></footer>}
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
