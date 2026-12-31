import type { ComponentPropsWithRef } from "react";

export function Count(props: Omit<ComponentPropsWithRef<"span">, "className">) {
  return <span {...props} className="ds-count text-note font-normal text-muted-foreground tabular-nums sm:text-xs" />;
}
