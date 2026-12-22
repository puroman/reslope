import type { ComponentPropsWithRef } from "react";
import "./panel.css";

export function Panel({ className, appearance, ...props }: ComponentPropsWithRef<"section"> & { appearance?: "glass" }) {
  return <section {...props} data-appearance={appearance} className={className ? `ds-panel ${className}` : "ds-panel"} />;
}
