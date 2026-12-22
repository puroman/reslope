import type { ComponentPropsWithRef } from "react";
import "./chip.css";

export type Tone = "neutral" | "success" | "warning" | "danger";

export function Chip({ tone = "neutral", className, ...props }: ComponentPropsWithRef<"span"> & { tone?: Tone }) {
  return <span {...props} data-tone={tone} className={className ? `ds-chip ${className}` : "ds-chip"} />;
}
