import { useState, type CSSProperties } from "react";
import { Heart, RefreshCw } from "lucide-react";
import { cn } from "../cn";
import { Button } from "../design";
import { barButton } from "./classes";
import type { LikesState } from "./core/likes";
import { useT } from "./locale";
import "./motion.css";

/** Where the hearts of the cloud fly, how far they lean and how large they are, in the order they leave. */
const hearts = [[-60, -95, -21, 14], [-22, -123, 19, 19], [6, -151, -21, 24], [-45, -95, 19, 14], [-8, -123, -21, 19], [-72, -151, 19, 24], [0, -95, -21, 14]];

/** Likes the artifact. `onPress` answers whether that is a new like, which a cloud of hearts celebrates. */
export function LoveButton({ likes: { count, liked }, known, saving, onPress }: LikesState & { onPress: () => Promise<boolean> }) {
  const t = useT();
  const [cloud, setCloud] = useState(false);
  async function press() {
    if (saving) return;
    setCloud(false);
    if (await onPress()) setCloud(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  // While the like is saved the button stays enabled, because a disabled one would lose the keyboard.
  return <Button className={cn("quick-love aria-disabled:opacity-45", barButton)} variant="ghost" size="sm" aria-label={known === "failed" ? t("Reload likes") : t("Like this artifact")} title={known === "failed" ? t("Reload likes") : t("Like")}
    aria-pressed={liked} aria-disabled={saving || undefined} disabled={known === "not yet"} onClick={() => void press()}>
    {known === "failed" ? <RefreshCw /> : <Heart stroke={liked ? "none" : "currentColor"} fill={liked ? "currentColor" : "none"} />}
    <span className="max-sm:truncate">{count}</span>
    {cloud && <span className="love-cloud pointer-events-none absolute inset-0 animate-[cloud-end_calc(var(--duration-progress)*1.1)_both] text-brand" aria-hidden="true" onAnimationEnd={event => { if (event.target === event.currentTarget) setCloud(false); }}>
      {hearts.map(([x, y, tilt, width], order) => <Heart key={order} fill="currentColor" stroke="none"
        className="absolute top-1/4 left-1/4 h-auto w-(--heart-width) opacity-0 motion-safe:animate-[heart-rise_calc(var(--duration-progress)*.82)_var(--ease-out)_var(--heart-delay)_both]" style={{
        "--x": `${x}px`, "--y": `${y}px`, "--tilt": `${tilt}deg`, "--heart-width": `${width}px`, "--heart-delay": `${order * 38}ms`,
      } as CSSProperties} />)}
    </span>}
  </Button>;
}
