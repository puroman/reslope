import { useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PublicInstance } from "@reslope/contracts/instance";
import { cn } from "@reslope/ui/cn";
import { panelSurface } from "@reslope/ui/design";
import { useFeedRail } from "@reslope/ui/feed/rail-header";
import { useUi } from "@reslope/ui/runtime";
import { ShellProvider, SideBody } from "./app-shell";
import { usePageSidebar } from "./page-workspace";
import { SidebarBrand, SidebarToggle, type Rail } from "./sidebar-controls";
import { useWorkspaceAccount } from "./use-workspace-account";

/** As the comments at the other side: below the bar, over the artifact, which shines through. */
const sideClass = cn("reader-sidebar fixed top-(--reader-top) bottom-0 start-0 z-[calc(var(--layer-overlay)+2)] flex w-66 max-w-[calc(100vw-3rem)] flex-col border-e border-border px-2 pt-2 outline-none", panelSurface,
  "transition-[translate] inert:transition-[translate,visibility] duration-(--duration-slow) ease-out starting:-translate-x-full inert:invisible inert:-translate-x-full motion-reduce:transition-none");

interface Props { instance?: PublicInstance; signInEnabled: boolean; over: RefObject<HTMLElement | null> }

/** The button of the library's sidebar in the bar of an artifact. The sidebar comes over the artifact, which keeps its place, and closes with a press beside it. It never stays open for the next one. */
export function ReaderSidebar(props: Props) {
  const rail = useFeedRail({ over: true }), [asked, setAsked] = useState(false);
  // Until somebody opens it, nothing asks the server for the library.
  if (rail.expanded && !asked) setAsked(true);
  return <>
    <span className="contents max-sm:hidden"><SidebarToggle rail={rail} notifications={{ signedIn: false, unread: false, waiting: 0 }} /></span>
    {/* The desktop app has the button in its own bar. The sidebar itself takes this over. */}
    {import.meta.env.VITE_DESKTOP && !asked && <SidebarBrand rail={rail} account={{ user: null, isAdmin: false, oidcEnabled: false }} />}
    {asked && props.over.current && createPortal(<Library {...props} rail={rail} />, props.over.current)}
  </>;
}

function Library({ instance, signInEnabled, rail }: Props & { rail: Rail }) {
  const { t } = useUi();
  const { account, refreshAuth } = useWorkspaceAccount(signInEnabled), { side, search } = usePageSidebar({ account, instance, rail });
  return <ShellProvider rail={rail} account={account} hasSessionHint refreshAuth={refreshAuth}>
    {/* The artifact is a page of its own and would keep a press to itself. */}
    {rail.drawer && <div className="fixed inset-x-0 top-(--reader-top) bottom-0 z-[calc(var(--layer-overlay)+1)]" onClick={() => rail.setMobileRailOpen(false)} aria-hidden="true" />}
    <aside data-on-canvas className={sideClass} id="feed-filters" aria-label={t("Filters")} tabIndex={-1} inert={!rail.expanded}><SideBody search={search}>{side}</SideBody></aside>
  </ShellProvider>;
}
