import { cn } from "../cn";
import { smallText } from "../design/overlay";

/* Class lists that the library shares with the pages in apps/web. */

/** The scrolling part of a page. The app frame places it by its `app-scroll` name. */
export const scrollClass = "app-scroll min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]";

/** The bar above that part. It lets through what scrolls under it, as the sidebar does. */
export const headClass = "app-head relative z-(--layer-header) border-b border-border bg-(--glass) [backdrop-filter:var(--blur)] forced-colors:[backdrop-filter:none]";

/** The same part under a list of the library: a quiet grid of dots, which moves with what lies on it. */
export const canvasClass = cn(scrollClass, "lib-canvas outline-none");

const cards = "lib-grid grid content-start p-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8";
export const gridClass = cn(cards, "grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-x-6 gap-y-8 max-sm:grid-cols-[repeat(2,minmax(0,1fr))] max-sm:gap-x-3 max-sm:gap-y-5");
/** One in a row on a phone. */
const largeClass = cn(cards, "grid-cols-[repeat(auto-fill,minmax(min(100%,360px),1fr))] gap-x-8 gap-y-10 max-sm:gap-y-7 [&_.ds-card-title]:text-[17px]/6 sm:[&_.ds-card-title]:text-base/5.5");

/** How `FeedList` lays out what it holds. */
export const viewClass = { large: largeClass, small: gridClass, table: "lib-table px-4 pt-3 pb-8 max-sm:px-2" };

/** Who and when truncate before the rest of a caption. */
export const whoClass = "min-w-0 truncate";

/** Space around a banner above the results. */
export const noticeClass = "lib-notice px-6 pt-4 max-sm:px-4";

export const errorClass = cn(smallText, "m-0 px-2 py-1 text-destructive");
