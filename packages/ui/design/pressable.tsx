import type { ComponentPropsWithRef } from "react";
import "./pressable.css";

export function Pressable({ className, type = "button", ...props }: ComponentPropsWithRef<"button">) {
  return <button {...props} type={type} className={className ? `ds-pressable ${className}` : "ds-pressable"} />;
}
