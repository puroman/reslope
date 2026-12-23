import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { focusRing, touchArea } from "./control-classes";

export function Pressable({ className, type = "button", ...props }: ComponentPropsWithRef<"button">) {
  return <button {...props} type={type} className={cn(
    "ds-pressable relative cursor-pointer appearance-none border-0 bg-transparent p-0 text-inherit [font:inherit] [text-align:inherit] disabled:cursor-not-allowed",
    focusRing, touchArea, className)} />;
}
