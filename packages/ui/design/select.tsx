import type { ComponentPropsWithRef } from "react";
import { useFieldControl } from "./field";
import "./select.css";

export function Select({ id, "aria-describedby": describedBy, className, variant, ...props }: ComponentPropsWithRef<"select"> & { variant?: "ghost" }) {
  const fieldProps = useFieldControl(id, describedBy);
  return <select {...props} {...fieldProps} data-variant={variant}
    className={className ? `ds-control ds-select ${className}` : "ds-control ds-select"} />;
}
