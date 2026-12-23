import type { ComponentPropsWithRef } from "react";
import { useFieldControl } from "./field";
import "./textarea.css";

export function Textarea({ id, "aria-describedby": describedBy, className, code, ...props }: ComponentPropsWithRef<"textarea"> & { code?: boolean }) {
  const fieldProps = useFieldControl(id, describedBy);
  return <textarea data-code={code || undefined} {...props} {...fieldProps}
    className={className ? `ds-control ds-textarea ${className}` : "ds-control ds-textarea"} />;
}
