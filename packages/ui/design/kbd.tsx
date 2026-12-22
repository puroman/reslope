import type { ComponentPropsWithRef } from "react";
import "./kbd.css";

export function Kbd({ className, ...props }: ComponentPropsWithRef<"kbd">) {
  return <kbd {...props} className={className ? `ds-kbd ${className}` : "ds-kbd"} />;
}
