import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { ArrowUpRight, Copy, Download, Ellipsis, Folder, FolderInput, Inbox, Link2, Paintbrush, Pin, PinOff, Trash2, UserPlus } from "lucide-react";
import { Button } from "./design/button";
import { Menu, MenuGroup, MenuItem, MenuLinkItem, MenuRadioGroup, MenuRadioItem } from "./design/menu";
import SiteDownload from "./reader/site-download";
import { useUi } from "./runtime";

type ItemLink = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { slug: string; href: string }>;

/** The one menu of a card. It offers what it gets a callback for. */
export default function FeedActionsMenu({ slug, kind, href, title, SiteLink, request, pinned, folderId, folders, download, first, onShare, onCopy, onPin, onFork, onFile, onDelete, onDesign }: {
  slug: string; kind: ComponentProps<typeof SiteDownload>["kind"]; href: string; title: string; SiteLink: ItemLink; request: typeof fetch;
  pinned: boolean; folderId: string | null; folders: readonly { id: string; name: string }[];
  /** A line of the host, above all others. */
  first?: ReactNode;
  onShare?: (anchor: HTMLElement) => void; onPin?: () => void; onFile?: (folderId: string | null) => void; onDelete?: () => void;
  /** Without an account the menu also opens, copies the link and downloads. A download is always the current version,
      so `download` is off for an earlier one and for a link that someone shared. */
  onCopy?: () => void; download: boolean; onFork?: () => void;
  onDesign?: (anchor: HTMLElement) => void;
}) {
  const { t } = useUi();
  const trigger = useRef<HTMLButtonElement>(null);
  const [moving, setMoving] = useState(false);
  const [downloads, setDownloads] = useState(0);
  const downloadHost = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (downloads) downloadHost.current?.querySelector("button")?.click(); }, [downloads]);
  return <>
    <Menu align="end" className="w-54 max-sm:w-60" onOpenChange={open => { if (open) setMoving(false); }}
      trigger={<Button ref={trigger} variant="ghost" size="sm" iconOnly compactTouch aria-label={t("Actions for {title}", { title })}><Ellipsis aria-hidden="true" /></Button>}>
      <MenuGroup label={title}>
        {/* The folders take the place of the actions, so the keyboard moves on to the first folder. */}
        {moving && onFile ? <div key="move" ref={list => list?.querySelector<HTMLElement>("[role=menuitemradio]")?.focus()}>
          <MenuGroup label={t("Move to folder")}>
            <MenuRadioGroup value={folderId ?? ""} onValueChange={value => onFile(value || null)}>
              {folders.map(folder => <MenuRadioItem closeOnClick key={folder.id} value={folder.id} label={folder.name} icon={<Folder />} />)}
              <MenuRadioItem closeOnClick value="" label={t("No folder")} icon={<Inbox />} />
            </MenuRadioGroup>
          </MenuGroup>
        </div> : <>
          {first}
          {onCopy && <>
            <MenuLinkItem label={t("Open")} icon={<ArrowUpRight />} href={href} render={<SiteLink slug={slug} href={href} />} />
            <MenuItem label={t("Copy link")} icon={<Link2 />} onClick={onCopy} />
            {download && <MenuItem label={t("Download")} icon={<Download />} onClick={() => setDownloads(count => count + 1)} />}
          </>}
          {onFork && <MenuItem label={t("Save a copy")} icon={<Copy />} onClick={onFork} />}
          {onShare && <MenuItem label={t("Share")} icon={<UserPlus />} onClick={() => trigger.current && onShare(trigger.current)} />}
          {onPin && <MenuItem label={t(pinned ? "Unpin" : "Pin")} icon={pinned ? <PinOff /> : <Pin />} onClick={onPin} />}
          {onDesign && <MenuItem label={t("Edit cover")} icon={<Paintbrush />} onClick={() => trigger.current && onDesign(trigger.current)} />}
          {onFile && <MenuItem label={t("Move to folder")} icon={<FolderInput />} closeOnClick={false} onClick={() => setMoving(true)} />}
          {onDelete && <MenuItem label={t("Delete")} icon={<Trash2 />} tone="danger" onClick={onDelete} />}
        </>}
      </MenuGroup>
    </Menu>
    {downloads > 0 && <span ref={downloadHost} className="sr-only" inert aria-hidden="true">
      <SiteDownload slug={slug} kind={kind} request={request} />
    </span>}
  </>;
}
