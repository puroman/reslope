import { Search } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../cn";
import { Input } from "./input";
import { Kbd } from "./kbd";

export function SearchField({ shortcut, className, ...props }: Omit<ComponentProps<typeof Input>, "type"> & {
  shortcut?: ReactNode;
}) {
  return <div className="ds-search relative flex items-center">
    <Search className="pointer-events-none absolute start-2 text-muted-foreground" aria-hidden="true" />
    <Input {...props} type="search" className={cn("border-border bg-card ps-8 dark:bg-card", shortcut != null && "pe-10", className)} />
    {shortcut != null && <Kbd aria-hidden="true" className="pointer-events-none absolute end-2 pointer-coarse:hidden">{shortcut}</Kbd>}
  </div>;
}
