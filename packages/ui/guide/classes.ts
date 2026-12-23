import { cn } from "../cn";

/* Class lists that the setup page shares with the publishing reference in apps/web. */

export const guidePage = "guide mx-auto max-w-[880px] pt-10 text-base text-foreground sm:pt-16 sm:text-sm";
export const guideTitle = "m-0 text-[28px]/9 font-semibold tracking-(--tracking-display) text-balance sm:text-[32px]/10";

/** The reference arrives as HTML from the server, so its elements are styled from the article. */
export const prose = cn(
  "prose max-w-[46rem] text-base/6 sm:text-sm/6 [&>:first-child]:mt-0",
  "[&_h1]:mt-0 [&_h1]:mb-4 [&_h1]:text-xl [&_h1]:font-semibold",
  "[&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:border-b [&_h2]:border-border [&_h2]:pb-2 [&_h2]:text-lg/6.5 [&_h2]:font-semibold",
  "[&_h3]:mt-8 [&_h3]:mb-2 [&_h3]:text-[17px]/6 [&_h3]:font-semibold sm:[&_h3]:text-base/6",
  "[&_p]:mb-4 [&_strong]:font-semibold [&_a]:underline [&_a]:underline-offset-2 pointer-coarse:[&_td>a:only-child]:inline-block pointer-coarse:[&_td>a:only-child]:min-w-11 pointer-coarse:[&_td>a:only-child]:py-3.5",
  "[&_:is(ul,ol)]:mt-0 [&_:is(ul,ol)]:mb-4 [&_:is(ul,ol)]:ps-5 [&_li]:my-1.5 [&_li]:marker:text-muted-foreground",
  "[&_hr]:my-8 [&_hr]:h-px [&_hr]:border-0 [&_hr]:bg-border",
  "[&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:bg-accent [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.875em] [&_:not(pre)>code]:wrap-anywhere",
  "[&_pre]:mt-0 [&_pre]:mb-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-border [&_pre]:bg-muted [&_pre]:p-4 [&_pre_code]:font-mono [&_pre_code]:text-[13px]/5 sm:[&_pre_code]:text-xs/5",
  "[&_blockquote]:mx-0 [&_blockquote]:mb-5 [&_blockquote]:rounded-lg [&_blockquote]:border [&_blockquote]:border-border [&_blockquote]:bg-muted [&_blockquote]:px-4 [&_blockquote]:py-3 [&_blockquote]:text-(--color-text-secondary) [&_blockquote_p]:m-0 [&_blockquote_strong]:text-foreground",
  // A wide table scrolls itself, not the page.
  "[&_table]:mb-5 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-[13px]/5",
  "[&_:is(th,td)]:border [&_:is(th,td)]:border-border [&_:is(th,td)]:px-3 [&_:is(th,td)]:py-2 [&_:is(th,td)]:text-start [&_:is(th,td)]:align-top [&_th]:bg-muted [&_th]:font-medium [&_th]:whitespace-nowrap",
);
