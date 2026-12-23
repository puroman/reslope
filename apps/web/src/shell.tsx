import { SITE_NAME } from "@reslope/contracts/brand-card";
import { RouterLink } from "./router-link";
import { FileX, LockKeyhole, Search, Server } from "lucide-react";
import { useCallback, useContext, useMemo } from "react";
import { Link, NavLink, useLoaderData, useLocation } from "react-router";
import { EditorPage } from "./editor-page";
import { ArtifactPage } from "./reader";
import { NotificationTargetPage } from "./notification-target";
import { AuthorizationPage, DeviceActivationPage, MainPasscodePage, ReaderRecoveryPage, SharePage } from "./browser-pages";
import { FeedWorkspace, PageReceiver } from "./publish-workspace";
import { WorkspaceLayout } from "./workspace-layout";
import { FolderSync } from "./folder-sync";
import { BrowserAnalyticsMount } from "./browser-analytics";
import { WelcomeNotice } from "./welcome-notice";
import { adminNav } from "./admin-routes";
import { AdminPage } from "./admin-page";
import { AccountLanding, AccountPage } from "./account-page";
import { AppHead } from "./app-shell";
import { ExploreWorkspace } from "./explore";
import { PublicWorkspace } from "./workspace-layout";
import { AgentPage } from "./agent-page";
import { Collection } from "./collection";
import { ForgetUnavailableVisit } from "./recent-directory";
import { Directory } from "./directory";
import { Document, DocumentContext } from "./document";
import { translator } from "./i18n";
import { mountedPath } from "./paths";
import { isAccountRoute, type AccountRoute, type ShellPage } from "./presentation";
import { PublishPage } from "./publish-page";
import { ThemeProvider, ThemeToggle } from "@reslope/ui/theme";
import { cn } from "@reslope/ui/cn";
import { ButtonLink, ConfirmProvider, FocusCard, LucideProvider, Tile, ToastRegion, TooltipProvider } from "@reslope/ui/design";
import { scrollClass } from "@reslope/ui/feed/classes";
import { UiProvider } from "@reslope/ui/runtime";
import { useViewerNavigation } from "@reslope/ui/reader/viewer-navigation";

const topLink = cn(
  "border-b-2 border-transparent py-2 text-muted-foreground no-underline",
  "hover:border-primary hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground",
);

function isAccountPage(data: ShellPage): data is Extract<ShellPage, { page: AccountRoute }> {
  return isAccountRoute(data.page);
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
  const isReader = recovery || data.page === "artifact" || data.page === "main-passcode" || data.page === "notification-target" || (data.page === "share" && data.share.kind === "read");
  const guide = data.page === "agent-setup" || data.page === "agent-reference" ? data : null;
  const accountPage = isAccountPage(data) ? data : null;
  const receiver = data.page === "publish-from-page" ? data : null;
  const activation = data.page === "activate" ? data : null;
  const adminPage = data.page === "admin-console" ? data : null;
  const adminTitle = adminPage && adminNav.find(item => item.href === (
    adminPage.view === "tenant" ? "/admin/tenants" : pathname.replace(/\/$/, "")
  ))?.label;
  const workspace = guide ?? accountPage ?? receiver ?? adminPage;
  const listing = "presentation" in data ? data.presentation : undefined;
  const viewer = listing?.viewer;
  const landing = data.page === "home" && data.instance?.signInEnabled && !viewer && !recent;
  const publicDirectory = data.page === "explore";
  const errors = {
    "not-found": { title: t("Page not found"), description: t("Check the address or return to the home page.") },
    forbidden: { title: t("Access denied"), description: t("You do not have access to this page.") },
    gone: { title: t("Artifact unavailable"), description: t("This artifact is no longer available.") },
    unavailable: { title: t("Failed to load"), description: t("The service is temporarily unavailable.") },
  };
  const isFocus = data.page === "authorize" || (data.page === "share" && data.share.kind !== "read");
  const error = Object.hasOwn(errors, data.page) ? errors[data.page as keyof typeof errors] : undefined;

  return (
    <Document data={data}><UiProvider siteName={name} t={t} path={path} locale={data.locale} emailDomains={data.page === "artifact" ? data.artifact.management?.emailDomains ?? data.instance?.signInDomains : data.instance?.signInDomains}><ThemeProvider><LucideProvider><TooltipProvider><ToastRegion><ConfirmProvider>
      <a className="skip-link" href="#main">{t("Skip to content")}</a>
      <FolderSync signInEnabled={Boolean(data.instance?.signInEnabled)} />
      {data.instance?.analytics && <BrowserAnalyticsMount analytics={data.instance.analytics} basePath={basePath} signInEnabled={Boolean(data.instance.signInEnabled)} />}
      <WelcomeNotice />
      {data.page !== "home" && !publicDirectory && data.page !== "editor" && data.page !== "collection" && !activation && !isReader && !workspace && !isFocus && !error && <header className="top-bar border-b border-border bg-muted">
        <div className="mx-auto flex min-h-18 w-[calc(100%-2rem)] flex-wrap items-center gap-x-8 gap-y-3 py-3 sm:w-[min(72rem,100%-3rem)]">
          <Link className="inline-flex items-center gap-2 font-semibold wrap-anywhere text-foreground no-underline" to="/">
            <Tile /><span>{name}</span>
          </Link>
          <nav className="flex items-center gap-4" aria-label={t("Navigation")}>
            <NavLink className={topLink} to="/" end>{t("Home")}</NavLink>
            <NavLink className={topLink} to="/explore">{t("Explore")}</NavLink>
            <NavLink className={topLink} to="/for-agents">{t("Setup")}</NavLink>
          </nav>
          <div className="flex items-center sm:ms-auto">
            <ThemeToggle />
          </div>
        </div>
      </header>}
      {data.page === "editor" ? <EditorPage data={data} /> : workspace ? <WorkspaceLayout account={workspace.account} section={adminPage ? "admin" : undefined}
        headerCenter={adminTitle ? <span className="truncate text-base font-medium sm:text-sm">{t(adminTitle)}</span> : undefined}>
        {adminPage ? <AdminPage key={adminPage.account.user?.id ?? "operator"} data={adminPage} /> : receiver ? <PageReceiver /> : guide ? <AgentPage data={guide} /> : accountPage && <AccountPage key={accountPage.account.user?.id ?? "guest"} data={accountPage} />}
      </WorkspaceLayout> : activation ? <PublicWorkspace signInEnabled={activation.identity.oidcEnabled} landing={false}>
        <DeviceActivationPage key={activation.code} identity={activation.identity} initialCode={activation.code} basename={base} t={t} />
      </PublicWorkspace> : publicDirectory && listing ? <ExploreWorkspace signInEnabled={Boolean(data.instance?.signInEnabled)} listing={listing} />
        : landing ? <PublicWorkspace signInEnabled={Boolean(data.instance?.signInEnabled)} landing>
          <AccountLanding base={data.base} instance={data.instance} />
        </PublicWorkspace> : data.page === "home" ? <FeedWorkspace signInEnabled={Boolean(data.instance?.signInEnabled)} listing={listing}>
        {(viewer || listing?.anonymous) ? <>
          {listing && <Directory key={pathname + search} listing={listing} t={t} />}

        </> : <>
          <AppHead title={t("Your artifacts")} />
          <div className={scrollClass}><section className="intro">
            <p>{t("A shared home for published pages, reports, and documents.")}</p>
            <div className="intro-actions">
              <Link className="action" to="/explore">{t("Browse public artifacts")}</Link>
            </div>
          </section></div>
        </>}
      </FeedWorkspace> : data.page === "collection" ? <Collection token={data.token} basename={base} t={t}
        signInEnabled={Boolean(data.instance?.signInEnabled)} /> : data.page === "main-passcode" ? <MainPasscodePage page={data} basename={base} t={t} />
        : recovery ? <ReaderRecoveryPage page={recovery} basename={base} t={t} /> : <main id="main" tabIndex={-1} className={data.page === "artifact" || data.page === "notification-target" || (data.page === "share" && data.share.kind === "read") ? undefined : "focus-main"}>
        {data.page === "authorize" && <AuthorizationPage result={data.authorization} basename={base} t={t} />}
        {data.page === "publish" && <PublishPage signedIn={data.signedIn} signInEnabled={data.signInEnabled}
          guestSignInEnabled={data.instance?.guestSignInEnabled} basename={base} t={t} />}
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
            {data.page === "unavailable"
              ? <ButtonLink href={path(pathname + search)}>{t("Try again")}</ButtonLink>
              : <ButtonLink component={RouterLink} href={data.page === "forbidden" ? "/explore" : "/"}>
                {data.page === "forbidden" ? t("Browse public artifacts") : t("Back to home")}
              </ButtonLink>}
          </FocusCard>
        )}
      </main>}
    </ConfirmProvider></ToastRegion></TooltipProvider></LucideProvider></ThemeProvider></UiProvider></Document>
  );
}
