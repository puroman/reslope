import { useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { Maximize2, MessageCircle } from "lucide-react";
import { discussions, CommentsButton } from "@reslope/ui/comments/reader-actions";
import { Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { LikeItem } from "./reader-like";

/** What the desktop app's top panel shows and does in the place of this bar (`desktop/reader-bar.tsx`). A page in the browser has no use for it. */
export interface InPanel {
  word: "older" | "draft" | "retired" | null;
  /** Who can open the artifact is for this person to see. */
  shares: boolean;
  /** The menu has more than what the bar itself puts there. */
  menus: boolean;
  /** What came out of the panel last and is still open. A dialog that the menu opened has its own way out. */
  open: "share" | "more" | "dialog" | null;
  /** Share is saving and cannot close now. */
  saving: RefObject<boolean>;
  menu: boolean;
  share: (on: boolean) => void;
  more: (on: boolean) => void;
}

/** Where the menu is drawn and what it has besides the entries of the reader. Without a `box` it hangs at its button. */
export interface MenuPlace { box?: HTMLElement | null; content?: (element: HTMLElement | null) => void; first?: ReactNode; className?: string }

export interface ReaderBarProps {
  /** The artifact has the whole window, and `reader-group.tsx` stands over it. */
  full: boolean;
  onFull: () => void;
  title: string;
  toggle: RefObject<HTMLButtonElement | null>;
  /** The button of the sidebar, where the library has it. */
  sidebar?: ReactNode;
  back?: ReactNode;
  /** This person may have comments here. */
  comments: boolean;
  share?: ReactNode;
  menu: (place: MenuPlace) => ReactNode;
  /** The first entry of the menu: the way to the version that counts. False on a page that is closed, which has no menu at all. */
  first?: ReactNode;
  /** What a reader has to know about this version, with what they can do about it. */
  line?: ReactNode;
  /** Something that just happened. For a moment it takes the place of the line. */
  news?: string;
  panel: InPanel;
}

/** The bar over an artifact, as high as the one of the library. It has the colour of the artifact, which begins below it, so nothing of the artifact is ever behind it. */
export function ReaderBar({ full, onFull, title, sidebar, back, comments, share, menu, first, line, news }: ReaderBarProps) {
  const { t } = useUi(), said = useSyncExternalStore(discussions.subscribe, discussions.get, discussions.get);
  if (full) return null;
  const shows = comments && said.comments !== null;
  return <header data-on-canvas className="reader-bar fixed inset-x-0 top-0 z-(--layer-header) flex h-(--reader-top) items-center gap-1 border-b border-border bg-(--reader-canvas) text-foreground ps-2 pe-2 pt-[env(safe-area-inset-top)] sm:px-4.5 lg:px-3">
    {sidebar}
    {back}
    <h1 className="m-0 ms-1.5 min-w-0 truncate text-title font-semibold sm:text-base" title={title}>{title}</h1>
    <div className="reader-line ms-1.5 flex min-w-0 flex-none items-center gap-3 text-sm/5 max-sm:[&_.reader-way-out]:hidden" role="status">{news || line}</div>
    <div role="group" aria-label={t("Artifact actions")} className="ms-auto flex flex-none items-center gap-(--space-1)">
      {shows && (said.comments ? <CommentsButton {...said} comments={said.comments} /> : <Button variant="ghost" size="sm" iconOnly disabled aria-label={t("Comments")}><MessageCircle /></Button>)}
      {share}
      <Button variant="ghost" size="sm" iconOnly aria-label={t("Full screen")} title={t("Full screen")} onClick={onFull}><Maximize2 /></Button>
      {menu({ first: (first ?? said.like) && <>{first}{said.like && <LikeItem {...said.like} />}</> })}
    </div>
  </header>;
}

/** How Versions stands at the bar. */
export const popup = { side: "bottom", align: "end", sideOffset: 8 } as const;

/** Whether Play puts the comments and all of the reader but Back out of use. In the browser it covers them, or they stay as they are. */
export const aloneInPlay: boolean = false;
