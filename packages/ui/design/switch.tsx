import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { toggleBase } from "./control-classes";
import { useFieldControl } from "./field";

export function Switch({ id, "aria-describedby": describedBy, ...props }: Omit<ComponentPropsWithRef<"input">, "type" | "role" | "className">) {
  const fieldProps = useFieldControl(id, describedBy);
  return <input {...props} {...fieldProps} type="checkbox" role="switch" className={cn("ds-switch", toggleBase,
    "h-5 w-8 align-middle rounded-full border-0 bg-(--color-border-field) inset-shadow-[0_1px_--theme(--color-black/6%)] transition-[background-color] duration-(--duration-fast) ease-(--ease-out) checked:bg-primary sm:h-4.5 sm:w-7",
    "after:absolute after:start-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-(--color-preview-light) after:shadow-xs after:transition-[inset-inline-start] after:duration-(--duration-fast) after:ease-(--ease-out) sm:after:size-3.5",
    "checked:after:start-[calc(100%_-_--spacing(4.5))] checked:after:bg-primary-foreground sm:checked:after:start-[calc(100%_-_--spacing(4))]")} />;
}
