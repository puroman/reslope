import { SITE_NAME } from "@reslope/contracts/brand-card";
import { RouterLink } from "./router-link";
import { FileX, LockKeyhole, Search, Server } from "lucide-react";
import { useCallback, useContext, useMemo } from "react";
import { useLoaderData, useLocation } from "react-router";
import { ArtifactPage } from "./reader";
import { NotificationTargetPage } from "./notification-target";
import { AuthorizationPage, DeviceActivationPage, MainPasscodePage, ReaderRecoveryPage, SharePage } from "./browser-pages";
import { FeedWorkspace } from "./publish-workspace";
import { WorkspaceLayout } from "./workspace-layout";
import { FolderSync } from "./folder-sync";
import { HomeLink } from "./home-link";
import { BrowserAnalyticsMount } from "./browser-analytics";
import { useWorkspaceAccount } from "./use-workspace-account";
import { WelcomeNotice } from "./welcome-notice";
import { adminNav } from "./admin-routes";
import { AdminPage } from "./admin-page";
import { AccountLanding, AccountPage } from "./account-page";
import { AgentPage } from "./agent-page";
import { Collection } from "./collection";
import { ForgetUnavailableVisit } from "./recent-directory";
import { Directory } from "./directory";
import { Document, DocumentContext } from "./document";
import { translator } from "./i18n";
import { mountedPath } from "./paths";
import { isAccountRoute, type AccountRoute, type ShellPage } from "./presentation";
import { ThemeProvider } from "@reslope/ui/theme";
import { ButtonLink, ConfirmProvider, FocusCard, LucideProvider, ToastRegion, TooltipProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import { useViewerNavigation } from "@reslope/ui/reader/viewer-navigation";

function isAccountPage(data: ShellPage): data is Extract<ShellPage, { page: AccountRoute }> {
  return isAccountRoute(data.page);
}

/** Loads the page again once another account is signed in, so that an approval never names somebody else. */
export function AccountWatch({ signInEnabled, madeFor }: { signInEnabled: boolean; madeFor: string | null }) {
  useWorkspaceAccount(signInEnabled, madeFor);
  return null;
}

export function Shell() {
  const data = useLoaderData<ShellPage>();
  const { pathname, search, key } = useLocation();
  const t = useMemo(() => translator(data.locale), [data.locale]);
  const name = data.instance?.displayName ?? SITE_NAME;
  const base = useContext(DocumentContext)?.basename ?? "/";
  const path = useCallback((url: string) => mountedPath(base, url), [base]);
  const basePath = base === "/" ? "" : base;
  useViewerNavigation(key, basePath);
  const params = new URLSearchParams(search);
  const recent = (params.get("scope") ?? params.get("tab")) === "recent";
  const collectionParam = new URLSearchParams(search).get("collection");
  const collectionToken = collectionParam && /^[A-Za-z0-9_-]{1,200}$/.test(collectionParam) ? collectionParam : null;
  const recovery = data.page === "reader-denied" || data.page === "reader-version-missing" ? data : null;
  const guide = data.page === "agent-setup" || data.page === "agent-reference" ? data : null;
  const accountPage = isAccountPage(data) ? data : null;
  const adminPage = data.page === "admin-console" ? data : null;
  const adminTitle = adminPage && adminNav.find(item => item.href === (
    adminPage.view === "tenant" ? "/admin/tenants" : pathname.replace(/\/$/, "")
  ))?.label;
  const listing = "presentation" in data ? data.presentation : undefined;
  const landing = data.page === "home" && data.instance?.signInEnabled && !listing && !recent;
  const errors = {
    "not-found": { title: t("Page not found"), description: t("Check the address or return to the home page.") },
    forbidden: { title: t("Access denied"), description: t("You do not have access to this page.") },
    gone: { title: t("Artifact unavailable"), description: t("This artifact is no longer available.") },
    unavailable: { title: t("Could not load this page"), description: undefined },
  };
  const error = Object.hasOwn(errors, data.page) ? errors[data.page as keyof typeof errors] : undefined;

  return (
    <Document data={data}><UiProvider siteName={name} t={t} path={path} locale={data.locale} emailDomains={data.page === "artifact" ? data.artifact.management?.emailDomains ?? data.instance?.signInDomains : data.instance?.signInDomains}><ThemeProvider><LucideProvider><TooltipProvider><ToastRegion><ConfirmProvider>
      <a className="skip-link" href="#main">{t("Skip to content")}</a>
      <FolderSync signInEnabled={Boolean(data.instance?.signInEnabled)} />
      {data.instance?.analytics && <BrowserAnalyticsMount analytics={data.instance.analytics} basePath={basePath} signInEnabled={Boolean(data.instance.signInEnabled)} />}
      <WelcomeNotice />
      {guide ? <AgentPage data={guide} /> : accountPage ? <AccountPage key={accountPage.account.user?.id ?? "guest"} data={accountPage} />
        : adminPage ? <WorkspaceLayout account={adminPage.account} section="admin"
        headerCenter={adminTitle ? <span className="truncate text-base font-medium sm:text-sm">{t(adminTitle)}</span> : undefined}>
        <AdminPage key={adminPage.account.user?.id ?? "operator"} data={adminPage} />
      </WorkspaceLayout> : landing ? <AccountLanding instance={data.instance} /> : data.page === "home" ? <FeedWorkspace signInEnabled={Boolean(data.instance?.signInEnabled)} listing={listing}>
        {listing && <Directory key={pathname + search} listing={listing} t={t} />}
      </FeedWorkspace> : data.page === "collection" ? <Collection token={data.token} basename={base} t={t}
        signInEnabled={Boolean(data.instance?.signInEnabled)} /> : data.page === "main-passcode" ? <MainPasscodePage page={data} basename={base} t={t} />
        : recovery ? <ReaderRecoveryPage page={recovery} basename={base} t={t} /> : <main id="main" tabIndex={-1}>
        {data.page === "activate" && <>
          <AccountWatch signInEnabled={data.identity.oidcEnabled} madeFor={data.identityDigest} />
          <DeviceActivationPage key={data.code} identity={data.identity} initialCode={data.code} basename={base} t={t} />
        </>}
        {data.page === "authorize" && <AuthorizationPage result={data.authorization} basename={base} t={t} />}
        {data.page === "share" && <SharePage page={data} basename={base} t={t} />}
        {data.page === "artifact" && <ArtifactPage key={JSON.stringify([data.artifact.slug, data.artifact.management?.viewerId])}
          artifact={data.artifact} previewFile={data.previewFile} collection={collectionToken ?? undefined} readerBinding={data.readerBinding} />}
        {data.page === "notification-target" && <NotificationTargetPage key={data.target?.messageId} target={data.target} />}
        {data.page === "not-found" && /^\/s\/[^/]+\/?$/.test(pathname) && <ForgetUnavailableVisit />}
        {error && (
          <FocusCard title={error.title} description={error.description} glyph={
            data.page === "unavailable" ? <Server size={20} /> : data.page === "forbidden" ? <LockKeyhole size={20} />
              : data.page === "gone" ? <FileX size={20} /> : <Search size={20} />
          }>
            {data.page === "unavailable" ? <ButtonLink className="w-full" variant="primary" size="lg" href={path(pathname + search)}>{t("Try again")}</ButtonLink>
              : data.page === "forbidden" ? <ButtonLink className="w-full" variant="primary" size="lg" component={RouterLink} href="/?scope=public">{t("Browse public artifacts")}</ButtonLink>
              : <HomeLink t={t} />}
          </FocusCard>
        )}
      </main>}
    </ConfirmProvider></ToastRegion></TooltipProvider></LucideProvider></ThemeProvider></UiProvider></Document>
  );
}
