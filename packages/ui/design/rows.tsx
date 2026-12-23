import { cn } from "@reslope/ui/cn";
import type { ComponentPropsWithRef, ReactNode } from "react";

/** A raised group of hairline rows, shared by permission lists and settings. A table inside lines up with the rows. */
export function Rows({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={cn(
    "ds-rows overflow-hidden rounded-xl border border-border bg-card text-start shadow-(--shadow-xs) [--ds-table-inset:16px] [--ds-table-last-border:0]",
    className,
  )} />;
}

export function Row({ title, description, stackOnPhone, children, ...props }: Omit<ComponentPropsWithRef<"div">, "className" | "title"> & {
  title?: ReactNode;
  description?: ReactNode;
  stackOnPhone?: boolean;
  children?: ReactNode;
}) {
  const copy = title != null || description != null;
  const loading = "group-data-loading/row:flex group-data-loading/row:min-h-[1lh] group-data-loading/row:items-center";
  return <div {...props} data-stack-on-phone={stackOnPhone || undefined} className={cn(
    "ds-row ds-row-item group/row box-border grid min-h-15 items-center gap-x-4 border-border px-4 py-3 sm:min-h-14 [.ds-row+&]:border-t",
    copy ? "grid-cols-[minmax(0,1fr)_fit-content(276px)]" : "grid-cols-[minmax(0,1fr)]",
    stackOnPhone && "max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-y-2",
  )}>
    {copy && <div className="grid min-w-0 gap-0.5">
      {title != null && <span className={cn("ds-row-title text-base font-medium wrap-anywhere sm:text-sm", loading)}>{title}</span>}
      {description != null && <span className={cn("ds-row-description text-[13px]/[18px] text-muted-foreground wrap-anywhere sm:text-xs", loading)}>{description}</span>}
    </div>}
    {children != null && <SettingsControls className={cn(!copy && "flex-nowrap justify-start", stackOnPhone && "max-sm:justify-start")}>{children}</SettingsControls>}
  </div>;
}

export function SettingsControls({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={cn(
    "ds-row-control flex flex-wrap items-center justify-end gap-2 text-(--color-text-secondary) [&>.ds-control]:min-w-0 [&>.ds-control]:flex-auto",
    className,
  )} />;
}
