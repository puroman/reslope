import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { controlFrame } from "./control-classes";
import { useFieldControl } from "./field";

export function Input({ id, "aria-describedby": describedBy, className, ...props }: ComponentPropsWithRef<"input">) {
  const fieldProps = useFieldControl(id, describedBy);
  return <input {...props} {...fieldProps} className={cn(controlFrame, "ds-input h-9 sm:h-8 pointer-coarse:min-h-11", className)} />;
}
