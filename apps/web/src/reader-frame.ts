import { cn } from "@reslope/ui/cn";

/* An open side panel lies over the stage. */
export const viewerClass = "fs-viewer max-sm:data-bar:[--reader-top:calc(3.5rem_+_env(safe-area-inset-top,0px))] data-reader-data:[--reader-data-end:max(var(--space-2),env(safe-area-inset-bottom))] data-reader-data:[--reader-data-width:min(calc(var(--control-lg)*10),43%)]";
/** What lies over the stage says its words beside the docked comments. */
export const coverClass = "absolute inset-0 grid bg-background p-4 in-data-[dock=left]:pl-[calc(var(--activity-dock)+var(--space-4))] in-data-[dock=right]:pr-[calc(var(--activity-dock)+var(--space-4))]";
export const stageWrapClass = cn("fs-stage-wrap",
  "max-sm:in-data-reader-data:after:pointer-events-none max-sm:in-data-reader-data:after:absolute max-sm:in-data-reader-data:after:inset-0 max-sm:in-data-reader-data:after:bg-(--color-scrim) max-sm:in-data-reader-data:after:content-['']");
