import type { CSSProperties } from "react";
import "./skeleton.css";

export function Skeleton({ width = "100%", height = "var(--icon-md)" }: {
  width?: string;
  height?: string;
}) {
  const style = { "--ds-skeleton-width": width, "--ds-skeleton-height": height } as CSSProperties;
  return <div aria-hidden="true" className="ds-skeleton" style={style} />;
}
