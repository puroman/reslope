import { cn } from "../cn";
import { smallText } from "../design/overlay";

/* Class lists that the library shares with the pages in apps/web. */

/** The strip under a page head. The app frame places it by its `app-toolbar` name. */
export const toolbarClass = cn(
  "app-toolbar flex min-h-11 flex-none items-center gap-2 border-b border-border pe-3 ps-4",
  "max-sm:overflow-x-auto max-sm:[scrollbar-width:none]",
);

/** The scrolling part of a page. The app frame places it by its `app-scroll` name. */
export const scrollClass = "app-scroll min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]";

export const gridClass = cn(
  "lib-grid grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] content-start gap-x-5 gap-y-7 px-6 pt-3 pb-10",
  "max-sm:grid-cols-[repeat(2,minmax(0,1fr))] max-sm:gap-x-3 max-sm:gap-y-5 max-sm:px-4 max-sm:pt-2 max-sm:pb-8",
);

export const listClass = "lib-list px-4 pt-1 pb-8 max-sm:px-2";

/** The caption: one line that never wraps, where who and when truncate first. */
export const metaClass = "flex min-h-5 min-w-0 basis-full items-center gap-1.5";
export const whoClass = "min-w-0 truncate";

/** Space around a banner above the results. */
export const noticeClass = "lib-notice px-6 pt-4 max-sm:px-4";

export const errorClass = cn(smallText, "m-0 px-2 py-1 text-destructive");
