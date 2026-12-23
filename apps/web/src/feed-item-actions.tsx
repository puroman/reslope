import { readLocal, writeLocal } from "@reslope/ui/local-store";
import { FOLDERS_KEY, parseFolders, serializeFolders, createFolder, newFolderId, assignSite } from "@reslope/contracts/folders";
import { usePins } from "@reslope/ui/feed/use-pins";
import { useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes } from "react";
import { Link, useLocation, useNavigate, useRevalidator } from "react-router";
import { FileUp } from "lucide-react";
import { Button, useToast } from "@reslope/ui/design";
import FeedActionsMenu from "@reslope/ui/feed-actions-menu";
import { useSiteActions } from "@reslope/ui/site-actions";
import { useUi } from "@reslope/ui/runtime";
import ConfirmDialog from "@reslope/ui/confirm-dialog";
import SharePanel from "@reslope/ui/sharing/share-panel";
import MoveSharingDialog from "@reslope/ui/sharing/move-dialog";
import VersionUpload from "@reslope/ui/upload/version-upload";
import { ArtifactLifecycleDialog } from "./artifact-lifecycle-dialog";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import type { SharingPreview } from "@reslope/contracts/sharing-policy";
import type { Presentation } from "./presentation";

type Item = Presentation["items"][number];

export function FeedLink({ slug, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { slug: string; href: string }) {
  const location = useLocation();
  return <Link {...props} to={href} data-slug={slug} state={{ directory: location.pathname + location.search }} />;
}

export function useFeedItemActions(folders: NonNullable<Presentation["folders"]>, anonymous = false) {
  const localPins = usePins(null);
  const { t, request, json } = useUi();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const refresh = () => { void revalidator.revalidate(); };
  const actions = useSiteActions({}, { request, navigate, refresh });
  const { add: showToast } = useToast();
  useEffect(() => { if (actions.toast) showToast({ title: actions.toast }); }, [actions.toast, showToast]);
  const [sharing, setSharing] = useState<{ item: Item; anchor: HTMLElement } | null>(null);
  const [upload, setUpload] = useState<Item | null>(null);
  const [lifecycle, setLifecycle] = useState<{ item: Item; anchor: HTMLElement } | null>(null);
  const [move, setMove] = useState<{ slugs: string[]; folderId: string | null; preview: SharingPreview } | null>(null);
  const [busy, setBusy] = useState(false);
  const moving = useRef(false);
  const pinning = useRef(false);
  async function togglePin(item: Pick<Item, "id" | "pinned">) {
    if (anonymous) { await localPins.toggle(item.id); return; }
    if (pinning.current) return;
    pinning.current = true;
    try {
      await json("/api/me/pins/" + encodeURIComponent(item.id), { method: item.pinned ? "DELETE" : "PUT" });
      await revalidator.revalidate();
    } catch {
      actions.flash(t(item.pinned ? "Could not unpin. Try again." : "Could not pin. Try again."));
    } finally { pinning.current = false; }
  }
  async function fileIn(item: Item, folderId: string | null, name?: string) {
    if (moving.current || (!name && folderId === (item.folderId ?? null))) return;
    if (anonymous) {
      let state = parseFolders(readLocal(FOLDERS_KEY));
      if (name) { folderId = newFolderId(); state = createFolder(state, name, folderId, Date.now()); }
      state = assignSite(state, item.id, folderId);
      if (!writeLocal(FOLDERS_KEY, serializeFolders(state))) actions.flash(t("Could not move artifacts. {error}", { error: t("Failed to load") }));
      return;
    }
    moving.current = true;
    setBusy(true);
    try {
      if (name) {
        const { folder } = await json<{ folder: { id: string } }>("/api/me/folders", { method: "POST", body: { name } });
        folderId = folder.id;
        refresh();
      }
      const body = { slugs: [item.id], folderId };
      const preview = await json<SharingPreview>("/api/me/sharing/move", { method: "POST", body });
      if (preview.items.length || name) setMove({ ...body, preview });
      else {
        await json("/api/me/sharing/move", { method: "POST", body: { ...body, confirmation: preview.confirmation } });
        actions.flash(t("Moved to {name}", { name: folders.find(folder => folder.id === folderId)?.name ?? t("Unfiled") }));
        refresh();
      }
    } catch (error) {
      actions.flash(t("Could not move artifacts. {error}", { error: error instanceof Error ? error.message : t("Failed to load") }));
    } finally { moving.current = false; setBusy(false); }
  }
  function render(item: Item, canPin: boolean, appearance: "card" | "row" = "card") {
    const { id: slug, title, permissions } = item;
    const href = item.history?.href ?? artifactReferenceHref(slug, item.status);
    return <FeedActionsMenu slug={slug} href={href} title={title} kind={item.kind} permissions={permissions} request={request} SiteLink={FeedLink}
        folders={folders} folderId={item.folderId ?? null} pinned={Boolean(item.pinned)} moving={busy} appearance={appearance}
        onShare={anchor => setSharing({ item, anchor })} onCopy={() => void actions.copyLink(slug, item.history?.href)} onFork={item.history?.unavailable ? undefined : () => void actions.fork(slug, href)}
        onPin={canPin ? () => void togglePin(item) : undefined} onUpload={() => setUpload(item)} onDelete={() => actions.remove(slug, title)}
        onLifecycle={permissions?.canManageLifecycle ? anchor => setLifecycle({ item, anchor }) : undefined}
        onMove={id => void fileIn(item, id)} onNewFolder={name => void fileIn(item, null, name)} />;
  }
  function picker(item: Item) {
    return item.permissions?.canEditContent && <Button size="sm" className="lib-update-pick dark:bg-card dark:hover:bg-accent" data-persist onClick={() => setUpload(item)}
      aria-label={t("Upload a new version of {title}", { title: item.title })}><FileUp size={14} aria-hidden="true" /><span className="in-[.lib-item]:max-sm:sr-only">{t("Upload new version")}</span></Button>;
  }
  const dialogs = <>
    {lifecycle && <ArtifactLifecycleDialog key={lifecycle.item.id} slug={lifecycle.item.id} title={lifecycle.item.title}
      onClose={() => setLifecycle(null)} onSaved={() => { actions.flash(t("Artifact status saved")); refresh(); }} restoreFocus={lifecycle.anchor} />}
    {sharing && <SharePanel key={sharing.item.id} slug={sharing.item.id} artifactTitle={sharing.item.title ?? sharing.item.id} visibility={sharing.item.visibility ?? "private"} anchor={sharing.anchor}
      refresh={refresh} onClose={() => setSharing(null)} />}
    {upload && <VersionUpload key={upload.id} target={{ slug: upload.id, title: upload.title, kind: upload.kind, canOfficial: Boolean(upload.permissions?.canManageSharing) }}
      request={request} onClose={() => setUpload(null)} onPublished={refresh} />}
    {move && <MoveSharingDialog slugs={move.slugs} folders={folders} initialFolderId={move.folderId} initialPreview={move.preview}
      onSaved={refresh} onClose={() => setMove(null)} />}
    {actions.deleteRequest && <ConfirmDialog danger title={t('Delete "{title}"?', { title: actions.deleteRequest.title })}
      body={t("This site will no longer be accessible. Its files are retained temporarily according to the server's retention policy.")}
      confirmLabel={t("Delete site")} onConfirm={actions.confirmDelete} onClose={actions.cancelDelete} />}
  </>;
  return { render, picker, dialogs, togglePin, share: (item: Item, anchor: HTMLElement) => setSharing({ item, anchor }) };
}
