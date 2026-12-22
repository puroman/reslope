import type { ComponentPropsWithRef, ReactNode } from "react";
import { Skeleton } from "./skeleton";
import "./table.css";

export function Table({ className, ...props }: ComponentPropsWithRef<"table">) {
  return <div className="ds-table-scroll">
    <table {...props} className={className ? `ds-table ${className}` : "ds-table"} />
  </div>;
}

export function TableSkeleton({ columns, rows = 5, label }: { columns: readonly ReactNode[]; rows?: number; label?: string }) {
  return <Table aria-label={label} aria-busy="true">
    <thead><tr>{columns.map((column, i) => <th key={i} scope="col">{column}</th>)}</tr></thead>
    <tbody>
      {Array.from({ length: rows }, (_, row) => <tr key={row} className="ds-table-skeleton-row">
        {columns.map((_, i) => <td key={i}><Skeleton width={i === 0 ? "70%" : "50%"} height="var(--icon-sm)" /></td>)}
      </tr>)}
    </tbody>
  </Table>;
}
