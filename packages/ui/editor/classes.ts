/* Class lists that the editor and its version picker share. */
import { cn } from "../cn";
import { smallText } from "../design/overlay";

/** The bar over the page. The middle column keeps Edit and Preview centered; on a phone the bar wraps. */
export const editorBar = cn("editor-bar flex min-h-14 flex-none flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-border bg-card px-2 py-2 text-foreground",
  "sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-2 sm:px-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
export const editorBarLeft = "editor-bar-left flex min-w-0 items-center gap-2 max-sm:basis-full sm:col-start-1";
export const editorTitle = "header-title min-w-0 truncate text-base/6 font-medium sm:text-sm/5";
/** The version or file beside the title. It gives way before the title does. */
export const editorMeta = cn("editor-meta flex min-w-0 shrink-[4] items-center gap-1 text-muted-foreground", smallText);
