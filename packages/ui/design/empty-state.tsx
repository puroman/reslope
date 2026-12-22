import type { ReactNode } from "react";
import "./empty-state.css";

export function EmptyState({ title, heading: Heading = "h2", children, actions, icon }: {
  title: ReactNode;
  heading?: "h1" | "h2" | "h3" | "h4";
  children?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
}) {
  return <div className="ds-empty">
    {icon != null && <div className="ds-empty-icon" aria-hidden="true">{icon}</div>}
    <Heading className="ds-empty-title">{title}</Heading>
    {children != null && <div className="ds-empty-description">{children}</div>}
    {actions != null && <div className="ds-empty-actions">{actions}</div>}
  </div>;
}
