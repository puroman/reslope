import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { X } from "lucide-react";
import { PREVIEW_INTERACTION_EVENT } from "@reslope/contracts/browser";
import { cn } from "../cn";
import { Button, Pressable } from "../design";
import { useUi } from "../runtime";
import { REFRESH_APPLIED_EVENT, requestArtifactRefresh } from "./artifact-refresh";
import { useFrameMessage } from "./frame-message";
import { followVersions, type NewVersion } from "./version-feed";

export const AUTO_NOTE_MS = 6_000;

const noticeClass = cn("version-toast fixed bottom-[calc(var(--reader-bottom,--spacing(0))+max(--spacing(4.8),env(safe-area-inset-bottom)))] left-1/2 z-(--layer-toast) flex w-max max-w-[calc(100%_-_--spacing(8))] -translate-x-1/2 items-center gap-3",
  "box-border rounded-xl border border-border bg-(--color-tooltip) py-2 ps-4 pe-3 text-base/6 font-medium text-(--color-on-tooltip) shadow-(--shadow-md) sm:text-sm/5",
  // The comments sheet, or a comment being written there, needs the whole of a phone, so the notice waits until it closes. An upload takes the bottom, so there the notice goes to the top.
  // Beside a comment being written, the comments tell about the version themselves.
  "[:root:has(.activity-panel[data-mode=sheet],.comment-composer-sheet,.comment-newer)_&]:hidden",
  "max-sm:[:root:has(.inline-upload-feedback)_&]:top-[calc(var(--reader-top,--spacing(0))+var(--space-2))] max-sm:[:root:has(.inline-upload-feedback)_&]:bottom-auto");

/** Tells the reader about a new version. Those who edit the artifact get it at once, others when they ask. */
export default function SiteVersionWatcher({ slug, versionId, frameRef, autoRefresh = false, availableVersion, quiet = false }: {
  slug: string;
  versionId: string;
  frameRef: RefObject<HTMLIFrameElement | null>;
  autoRefresh?: boolean;
  /** A shortcut access check may see a publication before the event stream does. */
  availableVersion?: string;
  /** The page itself is telling about a version, so one that was applied needs no second notice. */
  quiet?: boolean;
}) {
  const { t, request, path } = useUi();
  const [fresh, setFresh] = useState<NewVersion & { applied: boolean }>();
  const [seenVersion, setSeenVersion] = useState<string>();
  if (availableVersion !== seenVersion) {
    setSeenVersion(availableVersion);
    if (availableVersion && availableVersion !== fresh?.id) setFresh({ id: availableVersion, applied: false });
  }
  const notice = useRef<HTMLDivElement>(null);
  const dismiss = () => setFresh(undefined);
  const announce = useEffectEvent((version: NewVersion) => {
    if (version.id !== availableVersion) setFresh({ ...version, applied: autoRefresh && requestArtifactRefresh(version.id, true) });
  });
  const follow = useEffectEvent(() => followVersions({
    stream: path(`/api/v1/artifacts/${slug}/events?${new URLSearchParams({ version: versionId })}`), shown: versionId, report: version => announce(version),
    latest: async () => {
      const answer = await request(`/api/v1/artifacts/${slug}/versions`, { cache: "no-store" }).catch(() => null);
      const body = answer?.ok ? await answer.json().catch(() => null) : null;
      return { id: body?.currentVersionId, ended: [401, 403, 404].includes(answer?.status ?? 0) };
    },
  }));
  useEffect(() => follow(), [slug, versionId]);
  useEffect(() => {
    window.addEventListener(REFRESH_APPLIED_EVENT, dismiss);
    return () => window.removeEventListener(REFRESH_APPLIED_EVENT, dismiss);
  }, []);

  useFrameMessage(frameRef, data => { if (fresh && data.type === PREVIEW_INTERACTION_EVENT) dismiss(); });
  useEffect(() => {
    if (!fresh) return;
    const expiry = fresh.applied ? setTimeout(dismiss, quiet ? 0 : AUTO_NOTE_MS) : undefined;
    const seen = () => notice.current?.checkVisibility();
    const onPointer = (event: PointerEvent) => { if (seen() && event.target instanceof Node && !notice.current?.contains(event.target)) dismiss(); };
    const onKey = (event: KeyboardEvent) => { if (seen() && event.key === "Escape") dismiss(); };
    // Working in the artifact dismisses the notice. Going to another window does not: it may not have been read yet.
    const onBlur = () => { if (document.activeElement === frameRef.current) dismiss(); };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(expiry);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [fresh, frameRef, quiet]);

  if (!fresh || (fresh.applied && quiet)) return null;
  const label = fresh.number ? t("Version {n} is here", { n: fresh.number }) : t("Artifact updated");
  return <div ref={notice} className={noticeClass} role="status">
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1"><span className="min-w-32 flex-[1_1_8rem] wrap-anywhere">{fresh.applied ? t("{label}. The page updates itself.", { label }) : label}</span>
    {!fresh.applied && <Button variant="primary" size="sm" className="max-w-full whitespace-normal" onClick={() => { if (requestArtifactRefresh(fresh.id)) dismiss(); }}>{t("Refresh to view")}</Button>}</div>
    <Pressable className="grid size-8 flex-none place-items-center rounded-md outline-current hover:bg-current/12" aria-label={t("Dismiss")} onClick={dismiss}><X size={16} aria-hidden="true" /></Pressable>
  </div>;
}
