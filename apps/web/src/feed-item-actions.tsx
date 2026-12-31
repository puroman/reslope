import { ShortcutEditor, useShortcutLabel } from "./shortcut-editor";
import { SquareArrowOutUpRight } from "lucide-react";
import { SaveTemplate } from "./template-editor";
import { readLocal, writeLocal } from "@reslope/ui/local-store";
import { FOLDERS_KEY, parseFolders, serializeFolders, assignSite, type FolderState } from "@reslope/contracts/folders";
import { usePins } from "@reslope/ui/feed/use-pins";
import { useEffect, useRef, useState, type AnchorHTMLAttributes } from "react";
import { Link, useLocation, useNavigate, useRevalidator } from "react-router";
import { MenuItem, useToast } from "@reslope/ui/design";
import FeedActionsMenu from "@reslope/ui/feed-actions-menu";
import { useSiteActions } from "@reslope/ui/site-actions";
import { useUi } from "@reslope/ui/runtime";
import SiteDeleteDialog from "@reslope/ui/reader/site-delete-action";
import SharePanel from "@reslope/ui/sharing/share-panel";
import MoveSharingDialog from "@reslope/ui/sharing/move-dialog";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import type { SharingPreview } from "@reslope/contracts/sharing-policy";
import { useMoves } from "./moves";
import type { Presentation } from "./presentation";

type Item = Presentation["items"][number];

export function FeedLink({ slug, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { slug: string; href: string }) {
  const location = useLocation();
  return <Link {...props} to={href} data-slug={slug} state={{ directory: location.pathname + location.search }} />;
}

export function useFeedItemActions({ folders = [], viewer, anonymous }: Pick<Presentation, "folders" | "viewer" | "anonymous">, templates = false) {
  const localPins = usePins(null);
  const { t, request, json } = useUi();
  const navigate = useNavigate(), { pathname } = useLocation();
  const revalidator = useRevalidator();
  const refresh = () => { void revalidator.revalidate(); };
  const moveOf = useMoves();
  const actions = useSiteActions({ request, navigate });
  const { add: showToast } = useToast();
  useEffect(() => { if (actions.toast) showToast({ title: actions.toast, data: { page: pathname } }); }, [actions.toast, showToast, pathname]);
  const shortcutLabel = useShortcutLabel();
  const [shortcut, setShortcut] = useState<string>();
  const [template, setTemplate] = useState<string>();
  const [sharing, setSharing] = useState<{ item: Item; anchor: HTMLElement } | null>(null);
  /** The moves that ask first, one after another. */
  const [deleting, setDeleting] = useState<{ slug: string; title: string } | null>(null);
  const [moves, setMoves] = useState<{ slugs: string[]; folder: { id: string; name: string } | null; preview: SharingPreview }[]>([]);
  const [move] = moves;
  /** The cards with a change under way. Another card does not wait for them. */
  const moving = useRef(new Set<string>()), pinning = useRef(new Set<string>());
  async function togglePin(item: Pick<Item, "id" | "pinned">) {
    if (anonymous) { await localPins.toggle(item.id); return; }
    if (pinning.current.has(item.id)) return;
    pinning.current.add(item.id);
    try {
      await json("/api/v1/me/pins/" + encodeURIComponent(item.id), { method: item.pinned ? "DELETE" : "PUT" });
      await revalidator.revalidate();
    } catch {
      actions.flash(t(item.pinned ? "Could not unpin. Try again." : "Could not pin. Try again."));
    } finally { pinning.current.delete(item.id); }
  }
  async function fileIn(item: Item, folderId: string | null) {
    if (moving.current.has(item.id) || folderId === (item.folderId ?? null)) return;
    if (anonymous) {
      const state = assignSite(parseFolders(readLocal(FOLDERS_KEY)), item.id, folderId);
      if (!writeLocal(FOLDERS_KEY, serializeFolders(state))) actions.flash(t("Could not move the artifact."));
      return;
    }
    moving.current.add(item.id);
    try {
      const body = { slugs: [item.id], folderId };
      // Another tab may have moved the artifact or renamed a folder since this page was read.
      const [preview, now] = await Promise.all([json<SharingPreview>("/api/v1/me/sharing/move", { method: "POST", body }), json<FolderState>("/api/v1/me/folders").catch(() => null)]);
      const named = (id: string | null) => (now?.folders ?? folders).find(folder => folder.id === id) ?? null;
      const folder = named(folderId), from = now && (now.assign[item.id] ?? null) !== (item.folderId ?? null) ? named(now.assign[item.id] ?? null) : null;
      if (preview.items.length) setMoves(waiting => [...waiting, { slugs: body.slugs, folder, preview }]);
      else {
        await json("/api/v1/me/sharing/move", { method: "POST", body: { ...body, confirmation: preview.confirmation } });
        actions.flash(!folder ? from ? t("Moved out of {from}", { from: from.name }) : t("Moved out of the collection")
          : from && from.id !== folder.id ? t("Moved from {from} to {name}", { from: from.name, name: folder.name }) : t("Moved to {name}", { name: folder.name }));
        refresh();
      }
    } catch (error) {
      actions.flash(t("Could not move the artifact.") + (error instanceof Error ? " " + error.message : ""));
    } finally { moving.current.delete(item.id); }
  }
  /** An owner manages here and does the rest in the reader. Without accounts this menu is all there is, and a visitor only reads. */
  function render(item: Item) {
    const { id: slug, title, kind, permissions, folderId = null } = item;
    const href = item.history?.href ?? artifactReferenceHref(slug, item.status);
    const own = Boolean(viewer || anonymous);
    const pins = own && item.pinned !== undefined, files = own && folders.length > 0 && (anonymous || item.relationship !== "public");
    // Recent may know nothing about an artifact but its address, and a menu without a line is no menu.
    const save = templates && item.relationship === "owned" && !item.takenDownAt && !item.status?.draft && (!item.status || item.status.lifecycle.state === "active");
    const launchable = shortcutLabel && Boolean(viewer) && !item.history?.unavailable && !item.history?.href.startsWith("/v/");
    if (viewer && !launchable && !save && !pins && !files && !permissions?.canManageSharing && !permissions?.canDelete) return null;
    return <FeedActionsMenu slug={slug} kind={kind} href={href} title={title} request={request} SiteLink={FeedLink} folders={folders} folderId={folderId} pinned={Boolean(item.pinned)}
      first={<>{moveOf(slug)?.line}
        {launchable && <MenuItem label={shortcutLabel} icon={<SquareArrowOutUpRight size={16} />} onClick={() => setShortcut(slug)} />}
      </>}
      onTemplate={save ? () => setTemplate(slug) : undefined}
      onCopy={viewer ? undefined : () => void actions.copyLink(slug, item.history?.href)}
      download={!item.history || item.history.href === artifactReferenceHref(slug)} onFork={anonymous ? () => void actions.fork(slug, href) : undefined}
      onShare={permissions?.canManageSharing ? anchor => setSharing({ item, anchor }) : undefined} onPin={pins ? () => void togglePin(item) : undefined}
      onFile={files ? id => void fileIn(item, id) : undefined} onDelete={permissions?.canDelete ? () => setDeleting({ slug, title }) : undefined} />;
  }
  const dialogs = <>
    {shortcut && viewer && <ShortcutEditor slug={shortcut} viewer={viewer} close={() => setShortcut(undefined)} />}
    {template && <SaveTemplate slug={template} onSaved={title => showToast({ title, data: { page: pathname } })} close={() => setTemplate(undefined)} />}
    {sharing && <SharePanel key={sharing.item.id} slug={sharing.item.id} artifactTitle={sharing.item.title ?? sharing.item.id} anchor={sharing.anchor}
      refresh={refresh} onClose={() => setSharing(null)} />}
    {move && <MoveSharingDialog key={move.slugs.join()} slugs={move.slugs} folder={move.folder} initialPreview={move.preview} onSaved={refresh} onClose={() => setMoves(waiting => waiting.slice(1))} />}
    {deleting && <SiteDeleteDialog key={deleting.slug} {...deleting} onDeleted={() => { actions.flash(t("Deleted")); refresh(); }} onClose={() => setDeleting(null)} />}
  </>;
  return { render, dialogs };
}
