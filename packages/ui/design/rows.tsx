import type { ComponentPropsWithRef, ReactNode } from "react";
import "./rows.css";

export function Rows({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={className ? `ds-rows ${className}` : "ds-rows"} />;
}

export function Row({ title, description, stackOnPhone, children, ...props }: Omit<ComponentPropsWithRef<"div">, "className" | "title"> & {
  title?: ReactNode;
  description?: ReactNode;
  stackOnPhone?: boolean;
  children?: ReactNode;
}) {
  return <div {...props} className="ds-row ds-row-item" data-stack-on-phone={stackOnPhone || undefined}>
    {(title != null || description != null) && <div className="ds-row-copy">
      {title != null && <span className="ds-row-title">{title}</span>}
      {description != null && <span className="ds-row-description">{description}</span>}
    </div>}
    {children != null && <div className="ds-row-control">{children}</div>}
  </div>;
}
