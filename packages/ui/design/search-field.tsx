import { Search } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../cn";
import { Input } from "./input";
import { Kbd } from "./kbd";

/** In the sidebar it is as quiet as the rows below it: a soft fill and no frame. */
const quietFrame = "border-transparent bg-foreground/5 inset-shadow-none hover:border-transparent hover:bg-foreground/7 dark:bg-foreground/5 dark:inset-shadow-none";

export function SearchField({ shortcut, quiet, className, ...props }: Omit<ComponentProps<typeof Input>, "type"> & {
  shortcut?: ReactNode;
  quiet?: boolean;
}) {
  return <div className="ds-search relative flex items-center">
    <Search className={cn("pointer-events-none absolute text-muted-foreground", quiet ? "start-2.5" : "start-2")} aria-hidden="true" />
    <Input {...props} type="search" className={cn("bg-card dark:bg-card", quiet ? "ps-9" : "ps-8", shortcut != null && "pe-14", quiet && quietFrame, className)} />
    {shortcut != null && <Kbd aria-hidden="true" className={cn("pointer-events-none absolute end-2 pointer-coarse:hidden", quiet && "border-transparent px-0")}>{shortcut}</Kbd>}
  </div>;
}
