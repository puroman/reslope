import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ComponentType } from "react";
import { ArrowUpRight, Copy, Download, Ellipsis, FileUp, Folder, FolderInput, FolderPlus, Inbox, Link2, Pencil, Pin, Share2, Tag, Trash2 } from "lucide-react";
import type { FeedPermissions } from "@reslope/contracts/directory";
import { Button } from "./design/button";
import { useConfirm } from "./design/confirm";
import { Menu, MenuItem, MenuLinkItem, MenuRadioGroup, MenuRadioItem, MenuSubmenu, Separator } from "./design/menu";
import SiteDownload from "./reader/site-download";
import { useUi } from "./runtime";
import "./feed/feed.css";

const NEW_FOLDER = "__new__";
type ActionPermissions = Partial<Pick<FeedPermissions, "canManageSharing" | "canEditContent" | "canDelete">>;
type ItemLink = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { slug: string; href: string }>;

export default function FeedActionsMenu({ slug, href, title, kind, permissions, SiteLink, request, editToken,
  pinned, folderId, folders, moving, sharingOpening, appearance = "card", onShare, onCopy, onPin, onUpload, onFork, onMove, onNewFolder, onDelete, onLifecycle }: {
  href?: string; slug: string; title: string; kind: string; permissions?: ActionPermissions; SiteLink: ItemLink;
  request: typeof fetch; editToken?: string; pinned: boolean; folderId: string | null;
  folders: readonly { id: string; name: string }[]; moving: boolean; sharingOpening?: boolean;
  appearance?: "card" | "row";
  onShare: (anchor: HTMLElement) => void; onCopy: () => void; onPin?: () => void; onUpload: () => void;
  onFork?: () => void; onMove: (id: string | null) => void; onNewFolder: (name: string) => void; onDelete: () => void;
  onLifecycle?: (anchor: HTMLElement) => void;
}) {
  const { t } = useUi();
  const { prompt } = useConfirm();
  const trigger = useRef<HTMLButtonElement>(null);
  const [download, setDownload] = useState(0);
  const downloadHost = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (download) downloadHost.current?.querySelector("button")?.click(); }, [download]);
  const label = t("Actions for {title}", { title });
  return <>
    <Menu align="end" trigger={<Button ref={trigger} variant={appearance === "card" ? "glass" : "ghost"} size={appearance === "card" ? "sm" : "xs"} iconOnly aria-label={label}
      compactTouch={appearance === "card"} data-touch={appearance === "card" || undefined}>
      <Ellipsis aria-hidden="true" />
    </Button>}>
      <MenuLinkItem label={t("Open")} icon={<ArrowUpRight />} href={href ?? `/s/${slug}`} render={<SiteLink slug={slug} href={href ?? `/s/${slug}`} />} />
      {permissions?.canManageSharing && <MenuItem label={t("Share")} icon={<Share2 />} disabled={sharingOpening}
        onClick={() => trigger.current && onShare(trigger.current)} />}
      <MenuItem label={t("Copy link")} icon={<Link2 />} onClick={onCopy} />
      {onPin && <MenuItem label={pinned ? t("Unpin artifact") : t("Pin artifact")} icon={<Pin />} onClick={onPin} />}
      <MenuItem label={t("Download")} icon={<Download />} onClick={() => setDownload(count => count + 1)} />
      <Separator />
      {permissions?.canEditContent && kind !== "document" && (
        <MenuLinkItem label={t("Edit")} icon={<Pencil />} href={`/s/${slug}/edit`} render={<SiteLink slug={slug} href={`/s/${slug}/edit`} />} />
      )}
      {permissions?.canEditContent && <MenuItem label={t("Upload new version")} icon={<FileUp />} onClick={onUpload} />}
      {onLifecycle && <MenuItem label={t("Artifact status")} icon={<Tag />} onClick={() => trigger.current && onLifecycle(trigger.current)} />}
      {onFork && <MenuItem label={t("Save a copy")} icon={<Copy />} onClick={onFork} />}
      <MenuSubmenu label={t("Move to folder")} icon={<FolderInput />}>
        <MenuRadioGroup value={folderId ?? "unfiled"} onValueChange={value => {
          if (value === NEW_FOLDER) return;
          onMove(value === "unfiled" ? null : String(value));
        }}>
          <MenuRadioItem value="unfiled" label={t("Unfiled")} icon={<Inbox />} disabled={moving} />
          {folders.map(folder => <MenuRadioItem key={folder.id} value={folder.id} label={folder.name} icon={<Folder />} disabled={moving} />)}
        </MenuRadioGroup>
        <Separator />
        <MenuItem label={t("+ New folder…")} icon={<FolderPlus />} disabled={moving} onClick={() => {
          void prompt({ title: t("New folder name"), label: t("Folder name"), required: true, confirmLabel: t("Create folder") })
            .then(name => { if (name?.trim()) onNewFolder(name); });
        }} />
      </MenuSubmenu>
      {permissions?.canDelete && <>
        <Separator />
        <MenuItem label={t("Delete")} icon={<Trash2 />} tone="danger" onClick={onDelete} />
      </>}
    </Menu>
    {download > 0 && <span ref={downloadHost} className="lib-hidden" inert aria-hidden="true">
      <SiteDownload slug={slug} editToken={editToken} request={request} menuItem={false} />
    </span>}
  </>;
}
