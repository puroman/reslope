import { cn } from "@reslope/ui/cn";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Skeleton } from "./skeleton";

/* Callers write plain rows and cells, so the table styles them. Cells opt in to `data-wrap` for long text,
   `data-align` to place a column and `data-numeric` for figures. */
const tableClass = [
  "ds-table w-full border-collapse text-base sm:text-sm",
  "[&_:is(th,td)]:border-b [&_:is(th,td)]:border-border [&_:is(th,td)]:px-3 [&_:is(th,td)]:py-0 [&_:is(th,td)]:text-start [&_:is(th,td)]:whitespace-nowrap",
  "[&_td]:h-10 pointer-coarse:[&_td]:h-11 [&_td]:text-(--color-text-secondary)",
  "[&_th]:h-9 [&_th]:text-[13px]/[18px] [&_th]:font-medium [&_th]:text-muted-foreground sm:[&_th]:h-8 sm:[&_th]:text-xs",
  "[&_th[scope=row]]:text-base [&_th[scope=row]]:text-foreground sm:[&_th[scope=row]]:text-sm",
  "[&_:is(th,td):first-child]:ps-[var(--ds-table-inset,24px)] [&_:is(th,td):last-child]:pe-[var(--ds-table-inset,24px)]",
  "[&_:is(th,td):last-child:not([data-align])]:text-end [&_:is(th,td)[data-align=start]]:text-start [&_:is(th,td)[data-align=end]]:text-end",
  "[&_:is(th,td)[data-wrap]]:min-w-32 [&_:is(th,td)[data-wrap]]:whitespace-normal [&_td[data-numeric]]:tabular-nums",
  "[&_tbody_tr:last-child>*]:border-b-[length:var(--ds-table-last-border,1px)]",
];

export function Table({ className, ...props }: ComponentPropsWithRef<"table">) {
  return <div className="ds-table-scroll overflow-x-auto overflow-y-hidden scroll-p-1">
    <table {...props} className={cn(tableClass, "not-aria-busy:[&_tbody_tr]:hover:bg-accent", className)} />
  </div>;
}

export function TableSkeleton({ columns, rows = 5, label }: { columns: readonly ReactNode[]; rows?: number; label?: string }) {
  return <Table aria-label={label} aria-busy="true" className="[&_td:last-child>.ds-skeleton]:ms-auto">
    <thead><tr>{columns.map((column, i) => <th key={i} scope="col">{column}</th>)}</tr></thead>
    <tbody>
      {Array.from({ length: rows }, (_, row) => <tr key={row}>
        {columns.map((_, i) => <td key={i}><Skeleton width={i === 0 ? "70%" : "50%"} height="var(--icon-sm)" /></td>)}
      </tr>)}
    </tbody>
  </Table>;
}
