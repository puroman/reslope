import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useRevalidator } from "react-router";
import { cn } from "@reslope/ui/cn";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { PersonalSharingPreferences } from "@reslope/ui/sharing/default-settings";
import AuthorizationConsole from "@reslope/ui/sharing/authorization-console";
import AccountTools from "@reslope/ui/account/tools";
import { usePackageJobs } from "@reslope/ui/account/use-package-jobs";
import SignInLanding from "@reslope/ui/account/sign-in-landing";
import { NotificationsPage } from "@reslope/ui/notifications";
import { Banner, Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import ClaimArtifacts from "@reslope/ui/account/claim-artifacts";
import TenantSettings from "@reslope/ui/tenants/tenant-settings";
import type { AccountRoute, ShellPage } from "./presentation";
import { SettingsShell } from "./settings-layout";
import { loginPath } from "./paths";

export function SessionGuard({ userId, feedIdentityDigest, requireAdmin = false, children }: (
  { userId: string | null; feedIdentityDigest?: never } | { userId?: never; feedIdentityDigest: string }
) & { requireAdmin?: boolean; children: ReactNode }) {
  const { request, t } = useUi();
  const feed = feedIdentityDigest !== undefined;
  const expectedIdentity = feed ? feedIdentityDigest : userId;
  const [state, setState] = useState<"ready" | "checking" | "error">("ready");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    let identityUnconfirmed = false;
    let confirmedByRender = attempt === 0;
    const check = async () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      if ((!feed && !confirmedByRender) || identityUnconfirmed) setState("checking");
      confirmedByRender = false;
      try {
        const response = await request(feed ? "/api/v1/auth/me?controls=feed" : "/api/v1/auth/me", {
          cache: "no-store", signal: AbortSignal.any([current.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error("Identity unavailable");
        const { user, identityDigest, isAdmin, operator } = await response.json();
        if (current.signal.aborted) return;
        if (user !== null && (typeof user?.id !== "string" || (feed && typeof identityDigest !== "string"))) {
          throw new Error("Missing identity");
        }
        const identity = user === null ? null : feed ? identityDigest : user.id;
        if (identity !== expectedIdentity || (requireAdmin && isAdmin !== true && operator !== true)) {
          setState("checking");
          window.location.reload();
        } else {
          identityUnconfirmed = false;
          setState("ready");
        }
      } catch {
        if (!current.signal.aborted && (!feed || identityUnconfirmed)) setState("error");
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_CHANGE_KEY) return;
      identityUnconfirmed = true;
      void check();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    void check();
    return () => {
      controller?.abort();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [expectedIdentity, requireAdmin, feed, attempt, request]);
  return <>
    {state === "error" && <Banner tone="warning" announce="assertive" actions={<Button size="sm" onClick={() => setAttempt(n => n + 1)}>{t("Try again")}</Button>}>
      {t("Could not check which account is signed in.")}</Banner>}
    {state === "checking" && <p role="status" className="sr-only">{t("Loading…")}</p>}
    {/* Hidden without collapsing, so a re-check does not make the page jump. */}
    {feed ? state === "ready" && children : <div className={cn("session-guard", state !== "ready" && "invisible")} data-state={state} inert={state !== "ready"}>{children}</div>}
  </>;
}

export function AccountLanding({ instance, base }: { instance: ShellPage["instance"]; base: string }) {
  const { path } = useUi();
  const { pathname, search } = useLocation();
  const destination = path(pathname + search);
  const guestUrl = instance?.guestSignInEnabled ? path(loginPath(destination, true)) : undefined;
  return <SignInLanding instance={instance} base={base} loginUrl={path(loginPath(destination))} guestUrl={guestUrl} />;
}

export function AccountPage({ data }: { data: Extract<ShellPage, { page: AccountRoute }> }) {
  const { path } = useUi();
  const location = useLocation();
  const revalidator = useRevalidator();
  const [claimRevision, setClaimRevision] = useState(0);
  const { account } = data;
  const returnTo = path(location.pathname + location.search);
  const loginUrl = path(loginPath(returnTo));
  const loginRequired = !account.user && account.oidcEnabled;
  const settings = data.page !== "notifications" && (data.page === "claim" || !loginRequired);
  const packageJobs = usePackageJobs(settings ? account.user?.id ?? null : undefined);
  return <SessionGuard userId={account.user?.id ?? null}>
    {loginRequired && data.page !== "claim" ? <AccountLanding base={data.base} instance={data.instance} />
    : data.page === "notifications" ? <NotificationsPage />
    : <SettingsShell account={account} packageJobs={packageJobs} claimRevision={claimRevision}>
      {data.page === "claim" ? <ClaimArtifacts accountId={account.user?.id ?? null} onClaimed={() => {
        setClaimRevision(value => value + 1);
        void revalidator.revalidate();
      }} />
      : data.page === "tenants" ? <TenantSettings />
      : data.page === "sharing-preferences" ? account.user && <PersonalSharingPreferences />
      : data.page === "authorization" ? <AuthorizationConsole />
      : <AccountTools auth={account} packageJobs={packageJobs} requested={new URLSearchParams(location.search).get("tab")}
          loginHref={loginUrl} />}
    </SettingsShell>}
  </SessionGuard>;
}
