import { agentRecovery } from "@reslope/contracts/agent-recovery";
import { BRAND_CARD_SIZE, CARD_IMAGE_SEGMENT, instanceBrand } from "@reslope/contracts/brand-card";
import { previewLoadTrackerScript } from "@reslope/ui/comments/preview-load";
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { HydrationState } from "react-router";
import { translator } from "./i18n";
import type { ShellPage } from "./presentation";
import { THEME_INIT_SCRIPT, INITIAL_THEME_COLOR } from "@reslope/ui/theme";
import { mountedPath } from "./paths";

export type DocumentState = {
  basename: string;
  publicBase: string;
  script: string;
  styles: string[];
  fonts?: string[];
  hydration: HydrationState;
};

export const DocumentContext = createContext<DocumentState | null>(null);

function safeJson(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

const subscribeToHydration = () => () => {};

export function Document({ data, children }: { data: ShellPage; children: ReactNode }) {
  const cover = data.page === "artifact" || (data.page === "share" && data.share.kind === "read");
  const state = useContext(DocumentContext);
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  if (!state) throw new Error("Missing document state");
  const t = translator(data.locale);
  const brand = instanceBrand(data.instance?.displayName);
  const name = brand.displayName;
  const share = data.page === "share" ? data.share : undefined;
  const publicShare = share?.kind === "read" && share.publicCard ? share : undefined;
  const shareTitle = publicShare?.title ?? t(share?.kind === "gone" ? "This link is no longer valid" : "Protected content");
  const shareDescription = publicShare ? publicShare.description
    : share?.kind === "gone" ? null : t("Protected content for link recipients.");
  const headings = {
    editor: data.page === "editor" && data.editor.mode !== "denied"
      ? t("Edit {title}", { title: data.editor.mode === "source" ? data.editor.source.title : data.editor.picker.title })
      : t("Access denied"),
    account: t("Account"),
    notifications: t("Notification center"),
    "notification-target": t("Notifications"),
    claim: t("Add browser-created artifacts to my account"),
    tenants: t("Tenant settings"),
    "admin-console": t("Administration"),
    "sharing-preferences": t("Sharing preferences"),
    authorization: t("Authorization"),
    "agent-setup": t("Publish skill — for AI / agents"),
    "agent-reference": t("Full publishing guide"),
    home: name,
    explore: t("Explore"),
    authorize: t("Connect an application"),
    activate: t("Device authorization"),
    "main-passcode": t("Enter the passcode"),
    "reader-denied": t("Access denied"),
    "reader-version-missing": t("Version not found"),
    "publish-from-page": t("Publish the page you are looking at — {siteName}", { siteName: name }),
    publish: t("Publish HTML"),
    collection: t("Collection"),
    share: shareTitle,
    artifact: data.page === "artifact" ? data.artifact.title : "",
    gone: t("Artifact unavailable"),
    "not-found": t("Page not found"),
    forbidden: t("Access denied"),
    unavailable: t("Failed to load"),
  };
  const descriptions = {
    editor: null,
    account: null,
    notifications: null,
    "notification-target": null,
    "admin-console": null,
    "sharing-preferences": null,
    claim: null,
    tenants: null,
    authorization: null,
    "agent-setup": t("Send one address to your AI and it can publish front-end output as a link you can share and edit in place."),
    "agent-reference": null,
    home: t("A shared home for published pages, reports, and documents."),
    explore: t("Public artifacts on this deployment, most recently updated first."),
    authorize: t("Review a connection to your artifact account."),
    activate: t("Authorize a terminal or agent session."),
    "main-passcode": null,
    "reader-denied": null,
    "reader-version-missing": null,
    "publish-from-page": t("Drag a button to your bookmarks bar; after that any page (including local file:// files) can be published as a shareable link in one click."),
    publish: null,
    collection: null,
    share: shareDescription,
    artifact: data.page === "artifact" ? data.artifact.description : null,
    gone: t("This artifact is no longer available."),
    "not-found": t("Check the address or return to the home page."),
    forbidden: t("You do not have access to this page."),
    unavailable: t("The service is temporarily unavailable."),
  };
  const title = data.page === "home" ? name : data.page === "publish-from-page" ? headings[data.page] : `${headings[data.page]} — ${name}`;
  const description = descriptions[data.page];
  const robots = data.robots ?? (data.page === "unavailable" ? "noindex" : undefined);
  const publicCard = data.page === "artifact" && data.artifact.publicCard
    ? { title: data.artifact.title, ...data.artifact.publicCard }
    : publicShare ? { title: publicShare.title, description: publicShare.description, imageKey: publicShare.cardImageKey } : null;
  const protectedAddress = data.page === "artifact" || data.page === "main-passcode" || data.page === "forbidden" ||
    data.page === "gone" || data.page === "not-found" || data.page === "reader-denied" || data.page === "reader-version-missing" || Boolean(share);
  const socialTitle = publicCard?.title ?? (protectedAddress ? name : title);
  const socialDescription = publicCard ? publicCard.description : protectedAddress
    ? share?.kind === "gone" ? t("This link is no longer valid.")
      : share ? t("Protected content for link recipients.") : t("Open the link to view it on {siteName}. You may need to sign in.", { siteName: name })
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
        <meta name="viewport" content={`width=device-width, initial-scale=1${cover ? ", viewport-fit=cover" : ""}`} />
        <meta name="theme-color" content={INITIAL_THEME_COLOR} suppressHydrationWarning />
        {robots && <meta name="robots" content={robots} />}
        {(data.page === "authorize" || data.page === "activate" || share?.kind === "passcode") && <meta name="referrer" content="same-origin" />}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {(data.page === "artifact" || (data.page === "notification-target" && data.target) || share?.kind === "read") && <script dangerouslySetInnerHTML={{ __html: previewLoadTrackerScript }} />}
        <title>{title}</title>
        <meta name="application-name" content={name} />
        <link rel="manifest" href={mountedPath(state.basename, "/manifest.webmanifest")} />
        <link rel="icon" href={mountedPath(state.basename, "/favicon.ico")} sizes="any" />
        <link rel="icon" href={mountedPath(state.basename, "/icon.svg")} type="image/svg+xml" />
        <link rel="icon" href={mountedPath(state.basename, "/icon.png")} sizes="256x256" type="image/png" />
        <link rel="apple-touch-icon" href={mountedPath(state.basename, "/apple-icon.png")} sizes="180x180" type="image/png" />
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
      </head>
      <body>
        {children}
        {data.errorStatus && <aside className="container">
          <h2>{t("Agent access")}</h2>
          <p>{agentRecovery(state.publicBase, data.errorStatus, t)}</p>
        </aside>}
        {!hydrated && <script id="web-state" type="application/json" dangerouslySetInnerHTML={{ __html: safeJson(state) }} />}
        <script type="module" src={state.script} defer />
      </body>
    </html>
  );
}
