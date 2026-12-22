import type { ComponentPropsWithRef } from "react";
import { useFieldControl } from "./field";
import "./checkbox.css";

export function Checkbox({ id, "aria-describedby": describedBy, ...props }: Omit<ComponentPropsWithRef<"input">, "type" | "role" | "className">) {
  const fieldProps = useFieldControl(id, describedBy);
  return <input {...props} {...fieldProps} type="checkbox" className="ds-checkbox" />;
}
