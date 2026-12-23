import type { ComponentPropsWithRef, ReactNode } from "react";
import { useUi } from "../runtime";
import { Field } from "./field";
import { Row, Rows } from "./rows";
import { Skeleton } from "./skeleton";
import "./settings.css";

export function SettingsLayout({ sidebar, label, children }: { sidebar: ReactNode; label: string; children: ReactNode }) {
  return <div className="ds-settings-layout">
    <nav className="ds-settings-side" aria-label={label}>{sidebar}</nav>
    <div className="ds-settings-main">{children}</div>
  </div>;
}

export function SettingsNavGroup({ heading, children }: { heading?: ReactNode; children: ReactNode }) {
  return <div className="ds-settings-nav-group">
    {heading != null && <div className="ds-settings-nav-heading">{heading}</div>}
    {children}
  </div>;
}

export function SettingsPage({ title, description, actions, wide, children }: {
  wide?: boolean;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return <div className="ds-settings" data-wide={wide || undefined}>
    <header className="ds-settings-head">
      <div className="ds-settings-heading">
        <h1 className="ds-settings-title">{title}</h1>
        {description != null && <p className="ds-settings-description">{description}</p>}
      </div>
      {actions != null && <div className="ds-settings-actions">{actions}</div>}
    </header>
    {children}
  </div>;
}

export function SettingsSection({ title, description, action, heading: Heading = "h2", children, ...props }:
  Omit<ComponentPropsWithRef<"section">, "title"> & {
    title: ReactNode;
    description?: ReactNode;
    action?: ReactNode;
    heading?: "h2" | "h3";
  }) {
  return <section {...props} className="ds-settings-section">
    <div className="ds-settings-section-head">
      <Heading className="ds-settings-section-title">{title}</Heading>
      {action != null && <div className="ds-settings-section-action">{action}</div>}
    </div>
    {description != null && <p className="ds-settings-section-description">{description}</p>}
    {children}
  </section>;
}

export const SettingsRows = Rows;

export function SettingsRow({ id, label, hint, meta, children, ...props }: Omit<ComponentPropsWithRef<"div">, "className"> & {
  label: ReactNode;
  hint?: ReactNode;
  meta?: ReactNode;
}) {
  return <Field {...props} id={id} label={label} hint={hint} layout="row" className="ds-row ds-row-setting">
    <div className="ds-row-main">{children}</div>
    {meta != null && <div className="ds-row-meta">{meta}</div>}
  </Field>;
}

export function SettingsControls({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={className ? `ds-row-control ${className}` : "ds-row-control"} />;
}

export function SettingsToolbar({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={className ? `ds-settings-toolbar ${className}` : "ds-settings-toolbar"} />;
}

export function SettingsItem({ title, description, children }: { title?: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return <Row title={title} description={description} stackOnPhone>{children}</Row>;
}

export function SettingsItemSkeleton({ description = true }: { description?: boolean }) {
  return <Row aria-hidden="true" data-loading="" stackOnPhone
    title={<Skeleton width="40%" height="var(--icon-sm)" />}
    description={description ? <Skeleton width="60%" height="var(--space-3)" /> : undefined} />;
}

export function SettingsStats({ items }: { items: readonly { label: string; value: string; note?: string; href?: string }[] }) {
  const { Link } = useUi();
  return <div className="ds-stats">
    {items.map(item => {
      const content = <>
        <span className="ds-stat-value">{item.value}</span>
        <span className="ds-stat-label">{item.label}{item.note != null && <span className="ds-stat-note"> · {item.note}</span>}</span>
      </>;
      return item.href
        ? <Link key={item.label} href={item.href} className="ds-stat">{content}</Link>
        : <div key={item.label} className="ds-stat">{content}</div>;
    })}
  </div>;
}
