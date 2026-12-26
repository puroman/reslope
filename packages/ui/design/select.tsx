import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { controlFrame } from "./control-classes";
import { useFieldControl } from "./field";

const chevron = "bg-(image:--chevron) bg-no-repeat pe-8 bg-size-[16px] bg-position-[right_8px_center] rtl:bg-position-[left_8px_center] forced-colors:appearance-auto forced-colors:bg-none";
const ghost = "w-auto min-h-8 cursor-pointer border-transparent bg-transparent ps-1.5 pe-6 font-medium inset-shadow-none field-sizing-content bg-size-[14px] bg-position-[right_4px_center] hover:border-transparent hover:bg-accent disabled:border-transparent disabled:bg-transparent sm:min-h-7 rtl:bg-position-[left_4px_center] dark:bg-transparent dark:inset-shadow-none dark:hover:bg-accent";

export function Select({ id, "aria-describedby": describedBy, className, variant, ...props }: ComponentPropsWithRef<"select"> & { variant?: "ghost" }) {
  const fieldProps = useFieldControl(id, describedBy);
  const opens = !props.multiple && !props.size;
  return <select {...props} {...fieldProps} data-variant={variant}
    className={cn(controlFrame, "ds-select text-ellipsis pointer-coarse:min-h-11 [&_option]:bg-popover [&_option]:text-popover-foreground",
      opens && chevron, variant === "ghost" && ghost, className)} />;
}
