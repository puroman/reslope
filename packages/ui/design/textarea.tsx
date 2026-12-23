import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { controlFrame } from "./control-classes";
import { useFieldControl } from "./field";

export function Textarea({ id, "aria-describedby": describedBy, className, code, ...props }: ComponentPropsWithRef<"textarea"> & { code?: boolean }) {
  const fieldProps = useFieldControl(id, describedBy);
  return <textarea data-code={code || undefined} {...props} {...fieldProps}
    className={cn(controlFrame, "ds-textarea min-h-30 resize-y py-2 sm:min-h-30",
      code && "font-mono text-[13px]/5 sm:text-xs/[18px]", className)} />;
}
