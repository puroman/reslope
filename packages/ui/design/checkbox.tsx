import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { toggleBase } from "./control-classes";
import { useFieldControl } from "./field";

export function Checkbox({ id, "aria-describedby": describedBy, ...props }: Omit<ComponentPropsWithRef<"input">, "type" | "role" | "className">) {
  const fieldProps = useFieldControl(id, describedBy);
  return <input {...props} {...fieldProps} type="checkbox" className={cn("ds-checkbox", toggleBase,
    "box-border inline-grid size-4.5 place-items-center rounded-sm align-middle border border-(--color-border-strong) bg-card inset-shadow-[0_1px_--theme(--color-black/4%)] sm:size-4 dark:inset-shadow-[0_1px_--theme(--color-white/6%)]",
    "checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary",
    "checked:after:h-1 checked:after:w-2 checked:after:-translate-y-px checked:after:-rotate-45 checked:after:border-b-[1.5px] checked:after:border-l-[1.5px] checked:after:border-primary-foreground",
    "indeterminate:after:h-0.5 indeterminate:after:w-2 indeterminate:after:translate-y-0 indeterminate:after:rotate-0 indeterminate:after:border-0 indeterminate:after:bg-primary-foreground")} />;
}
