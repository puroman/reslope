import type { CSSProperties } from "react";

export function Skeleton({ width = "100%", height = "var(--icon-md)" }: {
  width?: string;
  height?: string;
}) {
  const style = { "--ds-skeleton-width": width, "--ds-skeleton-height": height } as CSSProperties;
  return <div aria-hidden="true" style={style}
    className="ds-skeleton h-(--ds-skeleton-height) w-(--ds-skeleton-width) rounded-lg bg-linear-to-r from-accent via-(--color-bg-active) to-accent bg-size-[200%_100%] motion-safe:animate-skeleton" />;
}
