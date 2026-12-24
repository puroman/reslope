import { CheckSquare, FolderInput, Share2, Trash2 } from "lucide-react";
import { Button } from "./design/button";
import { useUi } from "./runtime";
import { cn } from "./cn";
import { overlaySurface, smallText } from "./design/overlay";

/* It keeps its own width, not the half of the panel right of its anchor, so no button is squeezed.
   On a phone the actions move under the count, and a line replaces the first divider. */
const barClass = cn(overlaySurface,
  "lib-selbar absolute bottom-6 left-1/2 z-(--layer-sticky) flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-1 py-1 ps-3 pe-1 text-base font-medium sm:text-sm",
  "transition-[opacity,translate] duration-(--duration-base) ease-out motion-reduce:transition-none starting:translate-y-3 starting:opacity-0",
  "max-sm:bottom-[calc(16px+env(safe-area-inset-bottom,0px))] max-sm:flex-wrap max-sm:justify-between max-sm:ps-1",
);
const divider = "mx-1 h-4 w-px bg-input";
/* Important because base.css gives every svg `display: block`. */
const action = "max-sm:[&>svg]:hidden!";

/** On a phone the Display menu has it instead. */
export function SelectionToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { t } = useUi();
  return <Button variant="ghost" size="sm" className="lib-select-toggle max-sm:hidden" pressed={active} onClick={onClick}>
    <CheckSquare aria-hidden="true" />{t("Select")}
  </Button>;
}

export function SelectionBar({ count, empty, allSelected, canShareSelection, canDeleteSelection, moving = false,
  onToggleAll, onShare, onMove, onDelete, onDone }: {
  count: number; empty: boolean; allSelected: boolean; canShareSelection: boolean; canDeleteSelection: boolean;
  moving?: boolean; onToggleAll: () => void; onShare: () => void; onMove: () => void; onDelete: () => void; onDone: () => void;
}) {
  const { t } = useUi();
  return (
    <div className={barClass} role="group" aria-label={t("Selected artifacts")}>
      <span className="whitespace-nowrap max-sm:flex-1 max-sm:ps-2 max-sm:text-sm" aria-live="polite">{t("{n} documents selected", { n: count })}</span>
      <Button variant="ghost" size="sm" compactTouch disabled={empty} onClick={onToggleAll}>
        {allSelected ? t("Clear selection") : t("Select all")}
      </Button>
      <span className={cn(divider, "max-sm:m-0 max-sm:h-px max-sm:w-full max-sm:bg-border")} aria-hidden="true" />
      <Button variant="ghost" size="sm" compactTouch className={action} aria-haspopup="dialog" disabled={moving || !canShareSelection}
        aria-describedby={count > 0 && !canShareSelection ? "bulk-sharing-unavailable" : undefined} onClick={onShare}>
        <Share2 aria-hidden="true" />{t("Share")}
      </Button>
      <Button variant="ghost" size="sm" compactTouch className={action} aria-haspopup="dialog" disabled={moving || count === 0} onClick={onMove}>
        <FolderInput aria-hidden="true" />{t("Move documents")}
      </Button>
      <Button variant="ghost" size="sm" compactTouch className={action} aria-haspopup="dialog" disabled={moving || !canDeleteSelection} onClick={onDelete}>
        <Trash2 aria-hidden="true" />{t("Delete")}
      </Button>
      <span className={cn(divider, "max-sm:hidden")} aria-hidden="true" />
      <Button size="sm" compactTouch onClick={onDone}>{t("Done")}</Button>
      {count > 0 && !canShareSelection && (
        <p id="bulk-sharing-unavailable" className={cn(overlaySurface, smallText, "absolute start-0 bottom-[calc(100%+8px)] m-0 rounded-lg px-2 py-1 font-normal whitespace-nowrap text-(--color-text-secondary)")}>{t("Select only sites whose sharing settings you can manage.")}</p>
      )}
    </div>
  );
}
