import type { ComponentPropsWithRef } from "react";

export function Count(props: Omit<ComponentPropsWithRef<"span">, "className">) {
  return <span {...props} className="ds-count text-[13px]/[18px] font-normal text-muted-foreground tabular-nums sm:text-xs" />;
}
