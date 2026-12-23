import type { CSSProperties } from "react";
import "./progress.css";

export function Progress({ label, value, max = 100 }: { label: string; value?: number; max?: number }) {
  const limit = Number.isFinite(max) && max > 0 ? max : 100;
  const current = value != null && Number.isFinite(value) ? Math.max(0, Math.min(limit, value)) : undefined;
  const style = { "--ds-progress": current == null ? "40%" : `${100 * (current / limit)}%` } as CSSProperties;
  return <div className="ds-progress" role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={limit} aria-valuenow={current} style={style}>
    <span className="ds-progress-indicator" />
  </div>;
}
