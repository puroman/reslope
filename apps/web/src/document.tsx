import { instanceStyles } from "@reslope/contracts/look";
import { AGENT_HELP_HEADER, agentRecovery } from "@reslope/contracts/agent-recovery";
import { BRAND_CARD_SIZE, CARD_IMAGE_SEGMENT, instanceBrand } from "@reslope/contracts/brand-card";
import { previewLoadTrackerScript } from "@reslope/ui/comments/preview-load";
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { HydrationState } from "react-router";
import { earlyPressScript } from "./early-press";
import { translator } from "./i18n";
import { pageTitle } from "./page-title";
import type { ShellPage } from "./presentation";
import { THEME_INIT_SCRIPT, INITIAL_THEME_COLOR } from "@reslope/ui/theme";
import { iconPath, iconQuery } from "./shortcut-icons";
import { mountedPath } from "./paths";

export type DocumentState = {
  basename: string;
  publicBase: string;
  script: string;
  styles: string[];
  fonts?: string[];
  hydration: HydrationState;
  /** A script that adds the session's token to every write. */
  guard?: string;
};

export const DocumentContext = createContext<DocumentState | null>(null);

function safeJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

const subscribeToHydration = () => () => {};

export function Document({ data, children }: { data: ShellPage; children: ReactNode }) {
  const launch = data.page === "launch" ? data : null;
  const reader = Boolean(launch) || data.page === "artifact" || (data.page === "notification-target" && Boolean(data.target)) || (data.page === "share" && data.share.kind === "read");
  const state = useContext(DocumentContext);
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  if (!state) throw new Error("Missing document state");
  const t = translator(data.locale);
  const brand = instanceBrand(data.instance?.displayName, data.instance?.mark);
  const name = brand.displayName;
  const styles = instanceStyles(data.instance);
  const share = data.page === "share" ? data.share : undefined;
  const publicShare = share?.kind === "read" && share.publicCard ? share : undefined;
  const shareDescription = publicShare ? publicShare.description
    : share?.kind === "gone" ? null : t("For people who have the link.");
  const descriptions = {
    launch: null,
    account: null,
    inbox: null,
    "notification-target": null,
    administration: null,
    "agent-setup": t("Give your agent one address, and it publishes its pages as links that you can share and edit."),
    "agent-reference": null,
    home: t("Pages, reports and documents in one shared library."),
    authorize: t("An app asks for access to your account."),
    activate: t("Let a terminal or an agent use your account."),
    "main-passcode": null,
    "reader-denied": null,
    "reader-version-missing": null,
    collection: null,
    share: shareDescription,
    artifact: data.page === "artifact" ? data.artifact.description : null,
    gone: t("This artifact is no longer available."),
    "not-found": t("Check the address, or go to your library."),
    forbidden: t("Your account cannot open this page."),
    unavailable: t("The server cannot answer right now."),
  };
  const title = pageTitle(data, t);
  const description = descriptions[data.page];
  const robots = data.robots ?? (data.page === "unavailable" ? "noindex" : undefined);
  const publicCard = data.page === "artifact" && data.artifact.publicCard
    ? { title: data.artifact.title, ...data.artifact.publicCard }
    : publicShare ? { title: publicShare.title, description: publicShare.description, imageKey: publicShare.cardImageKey } : null;
  const protectedAddress = data.page === "artifact" || data.page === "notification-target" || data.page === "main-passcode" || data.page === "forbidden" ||
    data.page === "gone" || data.page === "not-found" || data.page === "reader-denied" || data.page === "reader-version-missing" || Boolean(share);
  const socialTitle = publicCard?.title ?? (protectedAddress ? name : title);
  const socialDescription = publicCard ? publicCard.description : protectedAddress
    ? share?.kind === "gone" ? t("This link no longer works.")
      : share ? t("For people who have the link.") : t("Open the link to view it on {siteName}. You may need to sign in.", { siteName: name })
    : description;
  const previewKey = data.canonicalUrl && publicCard?.imageKey;
  const size = previewKey ? BRAND_CARD_SIZE : brand.socialSize;
  const socialImage = previewKey
    ? `${data.canonicalUrl}/${CARD_IMAGE_SEGMENT}?v=${encodeURIComponent(previewKey)}`
    : state.publicBase + brand.socialImage;

  return (
    <html lang={data.locale} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content={`width=device-width, initial-scale=1${reader ? ", viewport-fit=cover" : ""}`} />
        <meta name="theme-color" content={INITIAL_THEME_COLOR} suppressHydrationWarning />
        {robots && <meta name="robots" content={robots} />}
        {(data.page === "authorize" || data.page === "activate" || share?.kind === "passcode") && <meta name="referrer" content="same-origin" />}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {state.guard && <script dangerouslySetInnerHTML={{ __html: state.guard }} />}
        {reader && <script dangerouslySetInnerHTML={{ __html: previewLoadTrackerScript }} />}
        {reader && <script dangerouslySetInnerHTML={{ __html: earlyPressScript }} />}
        <title>{title}</title>
        {/* For an agent that reads the source. People see only what the page says. */}
        {data.errorStatus && <meta name={AGENT_HELP_HEADER.toLowerCase()} content={agentRecovery(state.publicBase, data.errorStatus)} />}
        <meta name="application-name" content={name} />
        {launch ? <>
          <link rel="manifest" href={launch.address + "/manifest.webmanifest" + iconQuery(launch.icon)} />
          <link rel="icon" href={mountedPath(state.basename, iconPath(launch.icon, 192))} sizes="192x192" type="image/png" />
          <link rel="apple-touch-icon" href={mountedPath(state.basename, iconPath(launch.icon, 192))} />
        </> : <>
        <link rel="manifest" href={mountedPath(state.basename, "/manifest.webmanifest")} />
        <link rel="icon" href={mountedPath(state.basename, "/favicon.ico")} sizes="any" />
        <link rel="icon" href={mountedPath(state.basename, "/icon.svg")} type="image/svg+xml" />
        <link rel="icon" href={mountedPath(state.basename, "/icon.png")} sizes="256x256" type="image/png" />
        <link rel="apple-touch-icon" href={mountedPath(state.basename, "/apple-icon.png")} sizes="180x180" type="image/png" />
        </>}
        {description && <meta name="description" content={description} />}
        {data.canonicalUrl && <link rel="canonical" href={data.canonicalUrl} />}
        {data.canonicalUrl && <meta property="og:url" content={data.canonicalUrl} />}
        <meta property="og:type" content={publicCard ? "article" : "website"} />
        <meta property="og:site_name" content={name} />
        <meta property="og:title" content={socialTitle} />
        {socialDescription && <meta property="og:description" content={socialDescription} />}
        <meta property="og:locale" content="en_US" />
        <meta property="og:image" content={socialImage} />
        <meta property="og:image:width" content={String(size.width)} />
        <meta property="og:image:height" content={String(size.height)} />
        <meta property="og:image:alt" content={publicCard?.imageKey ? publicCard.title : name} />
        <meta name="twitter:card" content={size.width === size.height ? "summary" : "summary_large_image"} />
        <meta name="twitter:image" content={socialImage} />
        <meta name="twitter:title" content={socialTitle} />
        {socialDescription && <meta name="twitter:description" content={socialDescription} />}
        {state.fonts?.map(href => <link key={href} rel="preload" as="font" type="font/woff2" href={href} crossOrigin="anonymous" />)}
        {state.styles.map(href => <link key={href} rel="stylesheet" href={href} />)}
        {styles && <style data-instance="" dangerouslySetInnerHTML={{ __html: styles }} />}
      </head>
      <body>
        {children}
        {!hydrated && <script id="web-state" type="application/json" dangerouslySetInnerHTML={{ __html: safeJson(state) }} />}
        <script type="module" src={state.script} defer />
      </body>
    </html>
  );
}
