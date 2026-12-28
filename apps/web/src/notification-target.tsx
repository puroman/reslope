import { LockKeyhole } from "lucide-react";
import { ButtonLink, FocusCard } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import type { ShellPage } from "./presentation";
import { ArtifactPage } from "./reader";
import { RouterLink } from "./router-link";
import { useWorkspaceAccount } from "./use-workspace-account";

type Target = NonNullable<Extract<ShellPage, { page: "notification-target" }>["target"]>;

/** Opens the reader with the discussion a notification is about, on the version it was written on. */
export function NotificationTargetPage({ target }: { target: Target | null }) {
  return target ? <Discussion {...target} /> : <Unavailable />;
}

/** Says the same whether the discussion is gone or was never this person's to read. */
function Unavailable() {
  const { t } = useUi();
  return <FocusCard glyph={<LockKeyhole size={20} />} title={t("You cannot open this discussion")}
    description={t("It may be gone, or you may need to sign in. If somebody sent you a link to the artifact, read the discussion through that link.")}>
    <ButtonLink component={RouterLink} href="/">{t("Back to home")}</ButtonLink>
  </FocusCard>;
}

function Discussion({ userId, oidcEnabled, slug, title, scope: { siteId, versionId, entry }, threadId, filePath, packagePaths, notificationId, messageId, artifact, readerBinding }: Target) {
  const { account: { user, loading, error } } = useWorkspaceAccount(oidcEnabled);
  // The server showed this to `userId`. Someone else may have signed in to this browser since.
  if (!loading && !error && user?.id !== userId) return <Unavailable />;

  const shown = artifact ?? { slug, title, description: null, kind: packagePaths ? "folder" as const : "single" as const, version: { id: versionId } };
  return <ArtifactPage readerBinding={readerBinding} opened={{ threadId, notificationId, messageId, byLink: !artifact }}
    artifact={{ ...shown, discussion: { siteId, filePath, packagePaths, userId, oidcEnabled, ...(entry.kind === "share" && { shareId: entry.shareId }) } }} />;
}
