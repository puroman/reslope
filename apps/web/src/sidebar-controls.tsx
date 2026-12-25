import { Link } from "react-router";
import { PanelLeft } from "lucide-react";
import { Button, Tile, Tooltip } from "@reslope/ui/design";
import { useShortcut, type useFeedRail } from "@reslope/ui/feed/rail-header";
import { useUi } from "@reslope/ui/runtime";

export type Rail = ReturnType<typeof useFeedRail>;

/** The first row of the sidebar. The desktop app has both of these in its own strip. */
export function SidebarBrand({ rail }: { rail: Rail }) {
  const { t, siteName } = useUi();
  return <div className="mb-2 flex items-center gap-1">
    <Link className="app-brand flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-base font-medium text-foreground no-underline hover:bg-accent sm:h-8 sm:text-sm"
      to="/" aria-label={t("{siteName} home", { siteName })} onClick={() => rail.setMobileRailOpen(false)}>
      <Tile /><bdi className="truncate">{siteName}</bdi>
    </Link>
  </div>;
}

export function SidebarToggle({ rail }: { rail: Rail }) {
  const { t } = useUi();
  const label = t("Toggle sidebar");
  return <Tooltip label={label} shortcut={useShortcut("\\")}>
    <Button variant="ghost" size="sm" iconOnly aria-label={label} aria-expanded={rail.expanded} aria-controls="feed-filters" onClick={rail.toggleRail}>
      <PanelLeft aria-hidden="true" />
    </Button>
  </Tooltip>;
}
