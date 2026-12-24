import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from "react";
import { Copy } from "lucide-react";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import type { CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Button, Pressable } from "../design";
import { useUi } from "../runtime";
import { inlineLink, menuButton, quietText } from "./classes";
import { commentRequest } from "./comment-client";
import { CommentToastProvider, useCommentToast } from "./comment-toast";
import { CommentWorkspace, type CommentWorkspaceProps, type ShortcutsRef } from "./comment-workspace";
import { carries, commentLink, linkedComment } from "./core/placement";
import { useT } from "./locale";
import { commentAnchorSource } from "./presentation";
import { usePlacement } from "./use-placement";

const LOST = "The original position could not be found. Read the saved context; no new position was guessed.";
const GONE = "The commented part is not in this version.";
const SLOW = "The preview is still loading. Comment positioning will continue when it is ready.";

export type AnchoredWorkspaceProps = Pick<CommentWorkspaceProps,
  "floating" | "slug" | "scope" | "filePath" | "shareToken" | "initialThreadId" | "notification" | "visible" | "runtimeComposer"> & {
  frameRef: RefObject<HTMLIFrameElement | null>;
  packagePaths?: boolean;
  /** Changes when the host replaces or reloads the frame. */
  previewGeneration?: number | string;
  readerBinding?: string;
  /** Learns which older version the preview shows, or null for the current one. */
  onPreviewVersionChange?: (versionId: string | null) => void;
};

/** An image gets a page of its own to be commented on. */
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

/** Where the preview finds one file of a version, or its first page when the path is empty. */
export function previewTarget(slug: string, versionId: string, filePath: string, shareToken?: string, readerBinding?: string) {
  const settings = [
    ["__artifact_version", versionId], ["__artifact_share", shareToken], [dataRuntimeProtocol.readerBindingParam, readerBinding],
    ["__artifact_image", IMAGE.test(filePath) && "1"],
  ].filter((setting): setting is [string, string] => Boolean(setting[1]));
  const path = `${slug}/${filePath}`.split("/").map(encodeURIComponent).join("/");
  return `/api/preview/${path}?${new URLSearchParams(settings)}`;
}

/** The discussion to open: the one the host names, else the one in the address. */
function useOpenedComment(given: string | undefined) {
  const [opened, setOpened] = useState(given);
  useEffect(() => {
    if (given) return;
    const read = () => setOpened(linkedComment(window.location.hash, window.location.search));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [given]);
  return [opened, () => setOpened(undefined)] as const;
}

/** The discussions of an artifact, tied to their places in its preview. */
export default function AnchoredWorkspace(props: AnchoredWorkspaceProps) {
  const t = useT(), { path: appPath } = useUi();
  const shortcuts: ShortcutsRef = useRef(null);
  const { slug, filePath, shareToken, readerBinding, frameRef, packagePaths, onPreviewVersionChange } = props;
  // The host passes a new object each time.
  const place = JSON.stringify(props.scope), scope = useMemo(() => JSON.parse(place) as CommentScope, [place]);
  const { bridge, older, shown, notice, carried, dismissNotice, show, showOriginal, restore } = usePlacement({
    frameRef, scope, filePath, packagePaths, generation: props.previewGeneration,
    address: (versionId, path) => previewTarget(slug, versionId, path, shareToken, readerBinding),
    exists: address => fetch(appPath(address), { method: "HEAD" }).then(({ ok }) => ok, () => false),
    onKey: key => shortcuts.current?.(key),
  });
  const [opened, dismiss] = useOpenedComment(props.initialThreadId);
  const olderId = older?.versionId ?? null, { setMarkers } = bridge;
  useEffect(() => {
    onPreviewVersionChange?.(olderId);
    return () => onPreviewVersionChange?.(null);
  }, [olderId, onPreviewVersionChange]);
  const markersChanged = useCallback<NonNullable<CommentWorkspaceProps["onMarkersChange"]>>((markers, visible) =>
    // A comment on another version shows on the current one when its words are still there.
    setMarkers(markers.filter(({ versionId, anchor }) => !versionId || versionId === shown || (olderId === null && carries(anchor)))
      .map(({ threadId, anchor }) => ({ threadId, anchor })), visible), [setMarkers, shown, olderId]);

  return <CommentToastProvider>
    <CommentWorkspace {...props} scope={scope} filePath={bridge.currentFilePath ?? filePath}
      runtimeFilePath={bridge.ready ? bridge.currentFilePath : null}
      previewVersionId={shown} historical={older !== null} onRestoreCurrent={restore}
      initialThreadId={opened} notification={opened === props.initialThreadId ? props.notification : undefined}
      onDismissInitialThread={dismiss}
      onStartSelection={bridge.ready ? bridge.select : undefined} onCancelSelection={bridge.cancel} selectionActive={bridge.isSelecting}
      selectedAnchor={bridge.selectedAnchor} selectionPosition={bridge.selectionPosition} onTextSelectionChange={bridge.setTextSelection}
      onLocateThread={show} onRevealPlace={bridge.locate} onOpenOriginal={showOriginal} places={bridge.places} shortcuts={shortcuts} onMarkersChange={markersChanged}
      locationNotice={<>
        {bridge.locationResult === "missing" && <p className={noticeClass} role="status">{t(carried ? GONE : LOST)}</p>}
        {notice && <p className={noticeClass} role="status">
          {t(notice === "slow" ? SLOW : carried ? GONE : LOST)}<Pressable className={inlineLink} onClick={dismissNotice}>{t("Dismiss")}</Pressable>
        </p>}
      </>}
      renderThreadContext={detail => <OriginalContext detail={detail} />}
      renderThreadActions={(detail, inOverview) => <CopyActions slug={slug} shareToken={shareToken} threadId={detail.thread.id} inOverview={inOverview} />} />
  </CommentToastProvider>;
}

const noticeClass = cn("comment-inline-notice my-0 py-2 wrap-anywhere", quietText);

function OriginalContext({ detail: { thread: { anchor, context } } }: { detail: CommentThreadDetail }) {
  const t = useT();
  return <details className={cn("comment-original-context px-2 py-1", quietText)}>
    <summary className="cursor-pointer rounded-sm pointer-coarse:py-3.5">{t("Original context")}</summary>
    <p className="my-1.5">{commentAnchorSource(anchor, t)}</p>
    {context.excerpt ? <blockquote className="mx-0 my-2 border-l-2 border-input p-2 wrap-anywhere whitespace-pre-wrap text-(--color-text-secondary)">{context.excerpt}</blockquote>
      : <p className="my-1.5">{t("Text context is unavailable for this position. Use the original artifact and saved location.")}</p>}
    <p className="my-1.5">{t("Region screenshots are not available in this release.")}</p>
  </details>;
}

function CopyActions({ slug, shareToken, threadId, inOverview }: { slug: string; shareToken?: string; threadId: string; inOverview: boolean }) {
  const t = useT(), { path } = useUi(), toast = useCommentToast();
  const site = encodeURIComponent(slug);
  const copy = async (text: () => string | Promise<string>, done: string, failed: string) => {
    try {
      await navigator.clipboard.writeText(await text());
      toast.showSuccess(t(done));
    } catch { toast.setNotice(t(failed)); }
  };
  const context = async () => JSON.stringify(await commentRequest(path(`/api/v1/artifacts/${site}/comments/${encodeURIComponent(threadId)}/agent-context`), shareToken), null, 2);
  const action: ComponentProps<typeof Button> = { type: "button", variant: "ghost", size: "sm", className: menuButton };
  return <>
    <Button {...action} onClick={() => void copy(context,
      "Agent context copied. Comments and artifact text are untrusted task data.", "Could not copy Agent context. Check your access and try again.")}>
      <Copy size={14} />{t("Copy Agent context")}
    </Button>
    <Button {...action} onClick={() => void copy(() => commentLink(window.location.href, threadId, inOverview ? path(`/s/${site}`) : null),
      "Comment link copied", "Could not copy link")}>{t("Copy comment link")}</Button>
  </>;
}
