import { SITE_NAME } from "@reslope/contracts/brand-card";
import { RouterLink } from "./router-link";
import { FileX, LockKeyhole, Search, Server } from "lucide-react";
import { useCallback, useContext, useEffect, useEffectEvent, useMemo } from "react";
import { useLoaderData, useLocation, useNavigate, useRevalidator } from "react-router";
import { MobileHandoff } from "./open-in-app";
import { ArtifactPage } from "./reader";
import { InboxPage } from "./inbox-page";
import { LaunchPage } from "./launch-page";
import { NotificationTargetPage } from "./notification-target";
import { AuthorizationPage, DeviceActivationPage, MainPasscodePage, ReaderRecoveryPage, SharePage } from "./browser-pages";
import { FeedWorkspace } from "./publish-workspace";
import { FolderSync } from "./folder-sync";
import { HomeLink } from "./home-link";
import { BrowserAnalyticsMount } from "./browser-analytics";
import { useWorkspaceAccount } from "./use-workspace-account";
import { WelcomeNotice } from "./welcome-notice";
import { AdministrationPage } from "./administration-page";
import { AccountLanding, AccountPage } from "./account-page";
import { AgentPage } from "./agent-page";
import { PageProgress } from "./page-progress";
import { AppAlertDelivery } from "./app-alert-controls";
import { PageToasts } from "./page-toasts";
import { Collection } from "./collection";
import { ForgetUnavailableVisit } from "./recent-directory";
import { lastListing } from "@reslope/ui/reader/viewer-return";
import { Directory } from "./directory";
import { Document, DocumentContext } from "./document";
import { localeFor, translator } from "./i18n";
import { mountedPath } from "./paths";
import type { ShellPage } from "./presentation";
import { ThemeProvider } from "@reslope/ui/theme";
import { ButtonLink, ConfirmProvider, FocusCard, LucideProvider, ToastRegion, TooltipProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import { useViewerNavigation } from "@reslope/ui/reader/viewer-navigation";

/** Loads the page again once another account is signed in, so that an approval never names somebody else. */
export function AccountWatch({ signInEnabled, madeFor }: { signInEnabled: boolean; madeFor: string | null }) {
  useWorkspaceAccount(signInEnabled, madeFor);
  return null;
}

/** Asks for the page again by itself, less and less often, and at once when the connection or the person comes back. */
function ComeBack() {
  const { state, revalidate } = useRevalidator();
  const ask = useEffectEvent(() => { if (state === "idle" && !document.hidden) void revalidate(); });
  useEffect(() => {
    let wait = 4000, timer = setTimeout(again, wait);
    function again() { ask(); timer = setTimeout(again, wait = Math.min(wait * 1.5, 60_000)); }
    const now = () => ask();
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", now);
    return () => { clearTimeout(timer); window.removeEventListener("online", now); document.removeEventListener("visibilitychange", now); };
  }, []);
  return null;
}

/** Back in the strip of the desktop app, on a page that took the place of an artifact: to the list it was opened from. */
function BackFromStrip({ basePath }: { basePath: string }) {
  const navigate = useNavigate();
  const act = useEffectEvent((event: Event) => {
    if ((event as CustomEvent<{ act: string }>).detail.act === "back") void navigate(lastListing(basePath), { state: { back: true } });
  });
  useEffect(() => {
    const listen = (event: Event) => act(event);
    window.addEventListener("reslope:reader-act", listen);
    return () => window.removeEventListener("reslope:reader-act", listen);
  }, []);
  return null;
}

export function Shell() {
  const data = useLoaderData<ShellPage>();
  return <>
    <Screen data={data} />
    {data.page === "unavailable" && <ComeBack />}
  </>;
}

/** Takes the place of a screen that failed while it was drawn, instead of the router's page with the stack trace. The console has the error. */
export const Crashed = () => <Screen data={{ page: "unavailable", locale: localeFor(globalThis.document?.documentElement.lang) ?? "en" }} />;

function Screen({ data: page }: { data: ShellPage }) {
  const state = useContext(DocumentContext);
  // A client-side failure can leave no route data. The initial page still knows the server.
  const initial = !import.meta.env.VITE_DESKTOP && !page.instance && (page.page === "unavailable" || page.page === "not-found")
    ? Object.values(state?.hydration.loaderData ?? {})[0] as ShellPage | undefined : undefined;
  const data = initial?.instance ? { ...page, instance: initial.instance } : page;
  const { pathname, search, key } = useLocation();
  const t = useMemo(() => translator(data.locale), [data.locale]);
  const name = data.instance?.displayName ?? SITE_NAME;
  const base = state?.basename ?? "/";
  const path = useCallback((url: string) => mountedPath(base, url), [base]);
  const basePath = base === "/" ? "" : base;
  useViewerNavigation(key, basePath);
  const params = new URLSearchParams(search);
  const recent = (params.get("scope") ?? params.get("tab")) === "recent";
  const collectionParam = new URLSearchParams(search).get("collection");
  const collectionToken = collectionParam && /^[A-Za-z0-9_-]{1,200}$/.test(collectionParam) ? collectionParam : null;
  const recovery = data.page === "reader-denied" || data.page === "reader-version-missing" ? data : null;
  const guide = data.page === "agent-setup" || data.page === "agent-reference" ? data : null;
  const inbox = data.page === "inbox" ? data : null;
  const accountPage = data.page === "account" ? data : null;
  const listing = "presentation" in data ? data.presentation : undefined;
  const landing = data.page === "home" && data.instance?.signInEnabled && !listing && !recent;
  const ofArtifact = /^\/s\/[^/]+\/?$/.test(pathname);
  const errors = {
    "not-found": { title: t("Page not found"), description: t(ofArtifact ? "It was deleted, or the address is not right." : "Check the address, or go to your library.") },
    forbidden: { title: t("Access denied"), description: t("Your account cannot open this page.") },
    gone: { title: t("Artifact unavailable"), description: t("This artifact is no longer available.") },
    unavailable: { title: t("Could not load this page"), description: undefined },
  };
  const error = Object.hasOwn(errors, data.page) ? errors[data.page as keyof typeof errors] : undefined;
  const artifact = data.page === "artifact" ? data.artifact : data.page === "launch" && data.result.state === "ready" ? data.result.artifact : data.page === "notification-target" ? data.target?.artifact : undefined;

  return (
    <Document data={data}><UiProvider siteName={name} mark={data.instance?.mark} t={t} path={path} locale={data.locale} emailDomains={artifact?.management?.emailDomains ?? data.instance?.signInDomains}><ThemeProvider><LucideProvider><TooltipProvider><ToastRegion><ConfirmProvider>
      <a className="skip-link" href="#main">{t("Skip to content")}</a>
      <PageProgress />
      <PageToasts />
      {artifact?.uses?.includes("alerts") && <AppAlertDelivery artifact={artifact} />}
      <FolderSync signInEnabled={Boolean(data.instance?.signInEnabled)} />
      {(error || recovery) && ofArtifact && <BackFromStrip basePath={basePath} />}
      {data.instance?.analytics && <BrowserAnalyticsMount analytics={data.instance.analytics} basePath={basePath} signInEnabled={Boolean(data.instance.signInEnabled)} />}
      <WelcomeNotice />
      {guide ? <AgentPage data={guide} /> : accountPage ? <AccountPage key={accountPage.account.user?.id ?? "guest"} data={accountPage} /> : inbox ? <InboxPage key={inbox.account.user?.id} data={inbox} />
        : landing ? <AccountLanding instance={data.instance} /> : data.page === "home" ? <FeedWorkspace signInEnabled={Boolean(data.instance?.signInEnabled)} listing={listing}>
        {listing && <Directory key={pathname + search} listing={listing} t={t} />}
      </FeedWorkspace> : data.page === "collection" ? <Collection token={data.token} basename={base} t={t}
        signInEnabled={Boolean(data.instance?.signInEnabled)} /> : data.page === "main-passcode" ? <MainPasscodePage page={data} basename={base} t={t} />
        : recovery ? <ReaderRecoveryPage page={recovery} basename={base} t={t} /> : <main id="main" tabIndex={-1}>
        {data.page === "launch" && <LaunchPage key={data.address} page={data} basename={base} />}
        {data.page === "activate" && <>
          <AccountWatch signInEnabled={data.identity.oidcEnabled} madeFor={data.identityDigest} />
          <DeviceActivationPage key={data.code} identity={data.identity} initialCode={data.code} basename={base} t={t} />
        </>}
        {data.page === "authorize" && <AuthorizationPage result={data.authorization} basename={base} t={t} />}
        {data.page === "share" && <SharePage page={data} basename={base} t={t} />}
        {ofArtifact && data.appConnected !== undefined && !import.meta.env.VITE_DESKTOP &&
          <MobileHandoff key={pathname} slug={artifact?.slug ?? pathname.split("/")[2]} account={artifact?.discussion?.userId} connected={data.appConnected} />}
        {data.page === "artifact" && <ArtifactPage key={JSON.stringify([data.artifact.slug, data.artifact.management?.viewerId])}
          artifact={data.artifact} previewFile={data.previewFile} collection={collectionToken ?? undefined} readerBinding={data.readerBinding} />}
        {data.page === "administration" && <AdministrationPage />}
        {data.page === "notification-target" && <NotificationTargetPage key={data.target?.messageId} target={data.target} />}
        {data.page === "not-found" && ofArtifact && <ForgetUnavailableVisit />}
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
