import { cn } from "@reslope/ui/cn";
import type { CSSProperties } from "react";
import { useUi } from "../runtime";

export function Skeleton({ width = "100%", height = "var(--icon-md)" }: {
  width?: string;
  height?: string;
}) {
  const style = { "--ds-skeleton-width": width, "--ds-skeleton-height": height } as CSSProperties;
  return <div aria-hidden="true" style={style}
    className="ds-skeleton h-(--ds-skeleton-height) w-(--ds-skeleton-width) rounded-lg bg-linear-to-r from-accent via-(--color-bg-active) to-accent bg-size-[200%_100%] animate-late motion-safe:animate-skeleton" />;
}

/** Stands in for a list that is on its way, with rows as tall as the real ones. Only screen readers get the word. */
export function Waiting({ rows = 3, picture, className }: { rows?: number; picture?: boolean; className?: string }) {
  const { t } = useUi();
  return <div role="status" className={cn("ds-waiting animate-late", className)}>
    <span className="sr-only">{t("Loading…")}</span>
    {Array.from({ length: rows }, (_, row) => <div key={row} className="flex min-h-13.5 items-center gap-2.5 sm:min-h-12">
      {picture && <span className="flex-none"><Skeleton width="var(--control-md)" height="var(--control-md)" /></span>}
      <span className="grid flex-1 gap-2"><Skeleton width="60%" /><Skeleton width="40%" height="var(--space-3)" /></span>
    </div>)}
  </div>;
}
