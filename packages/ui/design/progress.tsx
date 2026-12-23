import { cn } from "@reslope/ui/cn";
import type { CSSProperties } from "react";

export function Progress({ label, value, max = 100 }: { label: string; value?: number; max?: number }) {
  const limit = Number.isFinite(max) && max > 0 ? max : 100;
  const current = value != null && Number.isFinite(value) ? Math.max(0, Math.min(limit, value)) : undefined;
  const style = { "--ds-progress": current == null ? "40%" : `${100 * (current / limit)}%` } as CSSProperties;
  return <div className="ds-progress h-1 overflow-hidden rounded-full bg-(--color-bg-active) forced-colors:outline" role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={limit} aria-valuenow={current} style={style}>
    <span className={cn(
      "block h-full w-(--ds-progress) rounded-[inherit] bg-primary transition-[width] duration-(--duration-slow) ease-out forced-colors:bg-current forced-colors:forced-color-adjust-none",
      current == null && "motion-safe:animate-progress",
    )} />
  </div>;
}
