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
  "lib-grid grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] content-start gap-x-5 gap-y-6 p-6",
  "max-sm:grid-cols-[1fr_1fr] max-sm:gap-x-3 max-sm:gap-y-4 max-sm:p-4",
);

/** One column of large previews. */
export const streamClass = cn(gridClass, "lib-stream grid-cols-[minmax(0,640px)] justify-center gap-8 max-sm:grid-cols-[minmax(0,1fr)]");

/** The caption: one line that never wraps, where who and when truncate first. */
export const metaClass = "flex min-h-5 min-w-0 basis-full items-center gap-1.5";
export const whoClass = "min-w-0 truncate";

/** Space around a banner above the results. */
export const noticeClass = "lib-notice px-6 pt-4 max-sm:px-4";

export const errorClass = cn(smallText, "m-0 px-2 py-1 text-destructive");

/** Teal that stays readable as an icon on a light surface, where the brand color is only a fill. */
export const brandIcon = "text-[color-mix(in_oklch,var(--ring)_75%,black)] dark:text-brand";

/** The pin button while it is on. */
export const pinToggle = cn(
  "lib-pin-toggle aria-pressed:text-[color-mix(in_oklch,var(--ring)_75%,black)] dark:aria-pressed:text-brand",
  "aria-pressed:[&>svg]:fill-current",
);
