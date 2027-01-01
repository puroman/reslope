import { cn } from "../cn";
import { touchLink } from "../design/control-classes";
import { smallText } from "../design/overlay";

/* Class lists that the comment screens share. */

export const bodyText = "text-base/6 sm:text-sm/5";
/** Times, places and other details next to a text. */
export const quietText = cn(smallText, "text-muted-foreground");
/** 11px, for counts and labels. */
export const microText = "text-2xs/4 font-medium";
/** A heading inside the panel or a card. */
export const headingText = "text-title font-semibold sm:text-base/6";

/** What makes a Pressable a plain text or icon button. */
export const plainButton = "inline-flex items-center justify-center gap-1.5 rounded-lg hover:bg-accent disabled:cursor-default disabled:opacity-64";
/** A button that reads as a link inside a sentence. */
export const inlineLink = "ms-1 rounded-sm text-foreground underline underline-offset-2 disabled:opacity-64";

/** The text of a message starts right of the author's picture, which is 32px on a phone and 28px above. */
export const besideAvatar = "ms-10 sm:ms-9";

/** The square buttons under the text of a comment. */
export const composerTool = "pointer-coarse:size-11";
/** A button in the menu of a comment, as wide as the menu. */
export const menuButton = "w-full justify-start gap-2 px-2 font-normal max-sm:min-h-11 pointer-coarse:min-h-11";
/** The square buttons at the top right of a message. */
export const messageTool = cn(touchLink, "grid size-8 cursor-pointer place-items-center rounded-lg p-0 text-muted-foreground hover:bg-accent hover:text-foreground sm:size-7");
/** Buttons side by side: under a finger an icon button is 44px wide, and none reaches over the next. */
export const touchRow = "pointer-coarse:[&>button]:before:min-w-0 pointer-coarse:[&>button[aria-label]]:w-(--control-touch)";
/** What went wrong, as a line of text. */
export const errorText = cn("m-0 text-destructive wrap-anywhere", bodyText);

/** Cards and sheets over the page. Readers write in them, so nothing shines through. */
export const cardSurface = "border border-border bg-card text-foreground shadow-(--shadow-lg)";
/** What scrolls in the sheet does not count for its lowest height. */
export const givesWay = "[[data-mode=sheet]:not([data-detent=typing])_&]:basis-0";
/** A sheet at the bottom of a phone, above an on-screen keyboard. */
export const sheetPlace = "fixed inset-x-0 top-auto bottom-[var(--comment-keyboard-inset,--spacing(0))] rounded-t-2xl border-b-0";

/** The buttons that the comments add to the reader's bar. A pressed one takes a teal that stays readable. */
export const barButton = cn("tabular-nums max-sm:min-w-0 max-sm:gap-1 max-sm:px-1",
  "aria-pressed:text-[color-mix(in_oklab,var(--ring)_60%,var(--foreground))] dark:aria-pressed:text-[color-mix(in_oklab,var(--ring)_60%,var(--foreground))]",
  "sm:aria-expanded:bg-(--color-bg-active)");
