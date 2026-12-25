import { Eye, Folder, Link2, MoreHorizontal, ShieldOff } from "lucide-react";
import { Button, Menu, MenuItem, Separator } from "../design";
import { useUi } from "../runtime";
import { canStopSharing, type DocumentSharingState, type SharingAction } from "./main-sharing-model";

const followLabel = { folder: "Restore folder sharing settings", all: "Restore shared settings" } as Record<string, string>;

export default function SharingMore({ data, disabled, onLinks, onViews, onAction }: {
  data: DocumentSharingState | null;
  disabled: boolean;
  onLinks?: () => void;
  onViews?: () => void;
  onAction: (action: SharingAction) => void;
}) {
  const { t } = useUi();
  const links = t("Independent sharing links") + (data?.links ? ` (${data.links})` : "");
  return <Menu align="end" modal={false} trigger={<Button variant="ghost" size="sm" iconOnly aria-label={t("More sharing options")} disabled={disabled}>
    <MoreHorizontal size={16} />
  </Button>}>
    {onLinks && <MenuItem icon={<Link2 size={16} />} label={links} onClick={onLinks} />}
    {onViews && <MenuItem icon={<Eye size={16} />} label={t("Who opened it")} onClick={onViews} />}
    {data?.follow && data.source === "manual" && <MenuItem icon={<Folder size={16} />}
      label={t(followLabel[data.follow.source] ?? "Restore default sharing settings")} onClick={() => onAction("follow")} />}
    {data && canStopSharing(data) && <>
      <Separator />
      <MenuItem icon={<ShieldOff size={16} />} label={t("Close all sharing…")} tone="danger" onClick={() => onAction("stop")} />
    </>}
  </Menu>;
}
