import { CheckSquare, FolderInput, Share2, Trash2 } from "lucide-react";
import { Button } from "./design/button";
import { useUi } from "./runtime";
import "./feed/feed.css";

export function SelectionToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { t } = useUi();
  return <Button variant="ghost" size="sm" className="lib-select-toggle" pressed={active} onClick={onClick}>
    <CheckSquare aria-hidden="true" /><span className="lib-toolbar-label">{t("Select")}</span>
  </Button>;
}

export function SelectionBar({ count, empty, allSelected, canShareSelection, canDeleteSelection, moving = false,
  onToggleAll, onShare, onMove, onDelete, onDone }: {
  count: number; empty: boolean; allSelected: boolean; canShareSelection: boolean; canDeleteSelection: boolean;
  moving?: boolean; onToggleAll: () => void; onShare: () => void; onMove: () => void; onDelete: () => void; onDone: () => void;
}) {
  const { t } = useUi();
  return (
    <div className="lib-selbar" role="group" aria-label={t("Selected artifacts")}>
      <span className="lib-selbar-count" aria-live="polite">{t("{n} documents selected", { n: count })}</span>
      <Button variant="ghost" size="sm" compactTouch disabled={empty} onClick={onToggleAll}>
        {allSelected ? t("Clear selection") : t("Select all")}
      </Button>
      <span className="lib-selbar-divider" aria-hidden="true" />
      <Button variant="ghost" size="sm" compactTouch aria-haspopup="dialog" disabled={moving || !canShareSelection}
        aria-describedby={count > 0 && !canShareSelection ? "bulk-sharing-unavailable" : undefined} onClick={onShare}>
        <Share2 aria-hidden="true" />{t("Share")}
      </Button>
      <Button variant="ghost" size="sm" compactTouch aria-haspopup="dialog" disabled={moving || count === 0} onClick={onMove}>
        <FolderInput aria-hidden="true" />{t("Move documents")}
      </Button>
      <Button variant="ghost" size="sm" compactTouch aria-haspopup="dialog" disabled={moving || !canDeleteSelection} onClick={onDelete}>
        <Trash2 aria-hidden="true" />{t("Delete")}
      </Button>
      <span className="lib-selbar-divider" aria-hidden="true" />
      <Button size="sm" compactTouch onClick={onDone}>{t("Done")}</Button>
      {count > 0 && !canShareSelection && (
        <p id="bulk-sharing-unavailable" className="lib-selbar-note">{t("Select only sites whose sharing settings you can manage.")}</p>
      )}
    </div>
  );
}
