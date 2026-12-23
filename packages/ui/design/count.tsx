import type { ComponentPropsWithRef } from "react";
import "./count.css";

export function Count(props: Omit<ComponentPropsWithRef<"span">, "className">) {
  return <span {...props} className="ds-count" />;
}
