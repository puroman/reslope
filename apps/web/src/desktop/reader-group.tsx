import { Heart, RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { ReaderActionsProps } from "@reslope/ui/comments/reader-actions";
import { cn } from "@reslope/ui/cn";
import { MenuItem, Pressable } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import * as floating from "../reader-group";
import { discussions, inPanel, tell } from "./reader-panel";

export type { InPanel, ReaderGroupProps } from "../reader-group";

/* The menu comes out of the panel: in the panel's colour at the top, at its full width at once, and it only grows downwards. */
const surfaceClass = cn("w-full overflow-hidden rounded-b-3xl text-popover-foreground shadow-lg outline-0 [interpolate-size:allow-keywords]",
  "bg-(--menu-glass) bg-linear-to-b from-(--reader-tab,var(--card)) to-transparent to-[34px] backdrop-blur-md backdrop-saturate-200 [--menu-glass:color-mix(in_oklch,var(--card)_90%,transparent)]",
  "forced-colors:border [@media(prefers-reduced-transparency:reduce)]:[--menu-glass:var(--card)]",
  "[transition:height_calc(220ms*var(--motion-scale))_var(--ease-out)_calc(70ms*var(--motion-scale))] motion-reduce:transition-none",
  "data-starting-style:h-0 data-ending-style:h-0 data-ending-style:[transition-delay:0s] data-ending-style:duration-(--duration-fast)",
  "[&>div]:max-h-[calc(100dvh-var(--space-2))] [&>div]:overflow-y-auto [&>div]:overscroll-contain");

function Like({ likes: { count, liked }, known, saving, onPress }: NonNullable<ReaderActionsProps["like"]>) {
  const { t } = useUi();
  const failed = known === "failed";
  return <MenuItem label={failed ? t("Reload likes") : liked ? t("Take the like back") : t("Like")} description={count > 0 ? t(count === 1 ? "1 like" : "{n} likes", { n: count }) : undefined}
    icon={failed ? <RefreshCw size={16} /> : <Heart size={16} fill={liked ? "currentColor" : "none"} />}
    disabled={known === "not yet"} closeOnClick={!failed} onClick={() => { if (!saving) void onPress(); }} />;
}

/** The app's panel has the buttons. This says how the reader stands, does what the panel asks for, and draws what opens. */
function PanelGroup({ toggle, news, back, tools, panel }: floating.ReaderGroupProps) {
  const { t } = useUi();
  const { comments, like } = useSyncExternalStore(discussions.subscribe, discussions.get);
  const [x, setX] = useState(0);
  const [menuBox, setMenuBox] = useState<HTMLElement | null>(null);
  const parked = useRef<HTMLDivElement>(null);
  const { word, open, menu, first, share, more } = panel!;

  useEffect(() => {
    tell({ comments: comments === null ? null : { open: comments?.open ?? null, unread: comments?.unread ?? 0 }, share: true, word, open: open ?? (comments?.shown ? "comments" : null) });
  });
  useEffect(() => () => tell(null), []);

  const act = useEffectEvent(({ detail }: CustomEvent<{ act: "back" | "comments" | "share" | "more"; on: boolean; x: number }>) => {
    const { act, on, x } = detail;
    if (Number.isFinite(x)) setX(x);
    if (act === "back") parked.current!.querySelector<HTMLElement>("[data-viewer-return]")?.click();
    else if (act === "share") { if (on !== (open === "share")) share(on); }
    else if (act === "more") { if (on !== (open === "more")) more(on); }
    else if (act === "comments" && comments && on !== (comments.shown && !open)) {
      share(false);
      if (!on || !comments.shown) comments.press();
      else more(false);
    }
  });
  useEffect(() => {
    const listen = (event: Event) => act(event as Parameters<typeof act>[0]);
    window.addEventListener("reslope:reader-act", listen);
    return () => window.removeEventListener("reslope:reader-act", listen);
  }, []);

  return <>
    {/* What the panel shows is not drawn here, but its way back and its menu are the reader's. */}
    <div ref={parked} hidden>{back}{tools?.(menuBox, undefined, <>{first}{like && <Like {...like} />}</>)}</div>
    {/* The keyboard comes back to this place, and the app takes it on to the panel. */}
    <Pressable ref={toggle} tabIndex={-1} aria-label={t("Artifact actions")} aria-expanded={false} onClick={() => more(true)}
      className="pointer-events-none fixed top-0 left-(--x) h-0 w-px opacity-0" style={{ "--x": `${x}px` } as CSSProperties} />
    {/* The artifact is a page of its own and would keep a press beside the menu to itself. */}
    {menu && <div className="fixed inset-0 z-(--layer-popover)" />}
    <div ref={setMenuBox} className="reader-panel-menu fixed top-0 left-[clamp(0px,var(--x),calc(100vw-17.125rem))] z-(--layer-popover) w-68.5 max-w-full" style={{ "--x": `${x}px` } as CSSProperties} />
    <div role="status" className={news ? "fixed top-3 left-1/2 z-(--layer-popover) -translate-x-1/2 rounded-xl border border-border bg-popover px-4 py-2 text-sm/5 font-medium text-popover-foreground shadow-lg" : "sr-only"}>{news}</div>
  </>;
}

/** These take the place of `../reader-group.tsx`. Until the app's panel has the buttons, the group floats as in the browser. */
export const ReaderGroup = inPanel ? PanelGroup : floating.ReaderGroup;
export const menuClass = inPanel ? cn(floating.menuClass, surfaceClass) : floating.menuClass;
export const popup = inPanel ? { side: "bottom", align: "start", sideOffset: 0 } as const : floating.popup;
export const popupClass = inPanel ? "rounded-t-none border-t-0 [--glass-strong:var(--reader-tab,var(--popover))] data-starting-style:scale-100 data-ending-style:scale-100" : floating.popupClass;
