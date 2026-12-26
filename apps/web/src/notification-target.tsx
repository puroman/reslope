import { LockKeyhole } from "lucide-react";
import { Link } from "react-router";
import { CommentSession } from "@reslope/ui/comments/session";
import SharedCommentShell from "@reslope/ui/comments/shared-comment-shell";
import { ButtonLink, FocusCard } from "@reslope/ui/design";
import ViewerBrand from "@reslope/ui/reader/viewer-brand";
import { useUi } from "@reslope/ui/runtime";
import type { ShellPage } from "./presentation";
import { RouterLink } from "./router-link";
import { useWorkspaceAccount } from "./use-workspace-account";

type Target = NonNullable<Extract<ShellPage, { page: "notification-target" }>["target"]>;

const SANDBOX = "allow-forms allow-modals allow-scripts allow-popups";
const replaceBrowserUrl = (url: string | URL) => window.history.replaceState(window.history.state, "", url);

/** Opens the discussion a notification is about, next to the version it was written on. */
export function NotificationTargetPage({ target }: { target: Target | null }) {
  return target ? <Discussion {...target} /> : <Unavailable />;
}

/** Says the same whether the discussion is gone or was never this person's to read. */
function Unavailable() {
  const { t } = useUi();
  return <FocusCard glyph={<LockKeyhole size={20} />} title={t("You cannot open this discussion")}
    description={t("It may be gone, or you may need to sign in. If somebody sent you a link to the artifact, open that link first, then come back.")}>
    <ButtonLink component={RouterLink} href="/">{t("Back to home")}</ButtonLink>
  </FocusCard>;
}

function Discussion({ userId, oidcEnabled, slug, title, scope, threadId, filePath, packagePaths, notificationId, messageId }: Target) {
  const { t, path, siteName } = useUi();
  const { account: { user, loading, error } } = useWorkspaceAccount(oidcEnabled);
  // The server showed this to `userId`. Someone else may have signed in to this browser since.
  if (!loading && !error && user?.id !== userId) return <Unavailable />;

  const version = new URLSearchParams({ __artifact_version: scope.versionId });
  const header = <header className="notification-viewer-header flex min-w-0 items-center gap-4 px-5 max-sm:px-3">
    <Link className="brand -ms-2 inline-flex min-h-11 min-w-11 flex-none items-center gap-2 px-2 text-foreground" to="/" aria-label={t("{siteName} home", { siteName })}><ViewerBrand /></Link>
    <strong className="truncate font-medium">{title}</strong>
  </header>;
  return <CommentSession.Provider value={{ auth: { user: { id: userId }, oidcEnabled, loading: false }, replaceBrowserUrl }}>
    <SharedCommentShell header={header} comments={{ slug, scope, filePath, packagePaths, initialThreadId: threadId, notification: { notificationId, messageId } }}>
      <div className="fs-stage-wrap"><div className="fs-stage">
        {/* SECURITY: without allow-same-origin, so the artifact cannot reach the reader's session. */}
        <iframe className="fs-frame" title={title} referrerPolicy="no-referrer" sandbox={packagePaths ? SANDBOX : `${SANDBOX} allow-downloads`}
          src={path(`/api/preview/${encodeURIComponent(slug)}/?${version}`)} />
      </div></div>
    </SharedCommentShell>
  </CommentSession.Provider>;
}
