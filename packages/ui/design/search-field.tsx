import { Search } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Input } from "./input";
import { Kbd } from "./kbd";
import "./search-field.css";

export function SearchField({ shortcut, ...props }: Omit<ComponentProps<typeof Input>, "type"> & {
  shortcut?: ReactNode;
}) {
  return <div className="ds-search" data-shortcut={shortcut != null || undefined}>
    <Search className="ds-search-icon" aria-hidden="true" />
    <Input {...props} type="search" />
    {shortcut != null && <Kbd aria-hidden="true">{shortcut}</Kbd>}
  </div>;
}
