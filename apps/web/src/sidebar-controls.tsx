import { Link } from "react-router";
import { PanelLeft } from "lucide-react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { cn } from "@reslope/ui/cn";
import { Button, Dot, Tile, Tooltip } from "@reslope/ui/design";
import { useShortcut, type useFeedRail } from "@reslope/ui/feed/rail-header";
import type { InboxBadge } from "@reslope/ui/inbox/badge";
import { useUi } from "@reslope/ui/runtime";
import { WorkspaceAccountButton } from "./workspace-account-button";

export type Rail = ReturnType<typeof useFeedRail>;

/** The first row of the sidebar: which server this is, and who is signed in. The button of the sidebar stands at its end. The desktop app has both of these in its own strip. */
export function SidebarBrand({ rail, account }: { rail: Rail; account: BrowserAccount & { loading?: boolean; error?: boolean } }) {
  const { t, siteName } = useUi(), { user } = account;
  const name = user && (user.displayName || user.email), waiting = account.loading && account.oidcEnabled;
  return <div className={cn("flex flex-none items-center gap-1", rail.phone ? "mb-2 pe-9 pt-1" : "pe-8 in-[.reader-sidebar]:pe-0")}>
    <Link className={cn("app-brand flex min-w-0 flex-1 items-center rounded-lg px-1.5 text-foreground no-underline hover:bg-accent", rail.phone ? "min-h-14 gap-3" : "min-h-10 gap-1.5 [&>.ds-tile]:size-6")}
      to="/" aria-label={t("{siteName} home", { siteName })} onClick={() => rail.setMobileRailOpen(false)}>
      <Tile size={rail.phone ? "lg" : "md"} round />
      <span className="grid min-w-0">
        <bdi className={cn("app-brand-name truncate font-semibold", rail.phone ? "text-lg/6" : "text-sm/5")}>{siteName}</bdi>
        {(name || waiting) && <bdi className={cn("app-brand-account truncate text-(--color-text-secondary)", rail.phone ? "text-sm/5" : "text-xs/4")}>{name || "\u00a0"}</bdi>}
      </span>
    </Link>
    <WorkspaceAccountButton account={account} variant="more" />
  </div>;
}

/** While the sidebar is closed, a dot here says that something in it is unread. */
export function SidebarToggle({ rail, notifications: { unread, waiting } }: { rail: Rail; notifications: InboxBadge }) {
  const { t } = useUi();
  const label = t("Toggle sidebar"), news = (unread || waiting > 0) && !rail.expanded;
  return <Tooltip label={label} shortcut={useShortcut("\\")}>
    <Button className="relative" variant="ghost" size="sm" iconOnly aria-label={label} aria-description={news ? t("Some unread") : undefined}
      aria-expanded={rail.expanded} aria-controls="feed-filters" onClick={rail.toggleRail}>
      <PanelLeft aria-hidden="true" />
      {news && <span className="absolute end-1 top-1 flex"><Dot /></span>}
    </Button>
  </Tooltip>;
}
