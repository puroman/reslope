import type { ComponentPropsWithRef } from "react";
import { useFieldControl } from "./field";
import "./input.css";

export function Input({ id, "aria-describedby": describedBy, className, ...props }: ComponentPropsWithRef<"input">) {
  const fieldProps = useFieldControl(id, describedBy);
  return <input {...props} {...fieldProps}
    className={className ? `ds-control ds-input ${className}` : "ds-control ds-input"} />;
}
