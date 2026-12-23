import { cn } from "@reslope/ui/cn";

/* The bar grows on a phone while it has a second line with the state of the live data. An open side panel narrows
   the stage; the bar is not rendered while the controls are closed, so the panel then takes the whole height. */
export const viewerClass = cn("fs-viewer max-sm:has-[.reader-data-freshness]:[--header-height:calc(var(--control-lg)+var(--space-6)+env(safe-area-inset-top))]",
  "data-reader-data:[--reader-data-end:max(var(--space-2),env(safe-area-inset-bottom))] data-reader-data:[--reader-data-top:var(--header-height)] data-reader-data:[--reader-data-width:min(calc(var(--control-lg)*10),43%)]",
  "not-has-[.reader-header]:data-reader-data:[--reader-data-top:0px]");
export const stageWrapClass = cn("fs-stage-wrap sm:in-data-reader-data:right-(--reader-data-width)",
  "max-sm:in-data-reader-data:after:pointer-events-none max-sm:in-data-reader-data:after:absolute max-sm:in-data-reader-data:after:inset-0 max-sm:in-data-reader-data:after:bg-(--color-scrim) max-sm:in-data-reader-data:after:content-['']");
