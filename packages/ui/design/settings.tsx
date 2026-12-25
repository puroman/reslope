import { cn } from "@reslope/ui/cn";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { useUi } from "../runtime";
import { Field } from "./field";
import { Row, Rows } from "./rows";
import { Skeleton } from "./skeleton";

export function SettingsLayout({ sidebar, label, children }: { sidebar: ReactNode; label: string; children: ReactNode }) {
  /* At least a screen tall: content that loads in never pushes what follows the template into view. */
  return <div className="ds-settings-layout grid min-h-dvh grid-cols-[minmax(0,1fr)] content-start items-start gap-x-4 sm:grid-cols-[176px_minmax(0,1fr)] min-[64.0625rem]:grid-cols-[208px_minmax(0,1fr)]">
    <nav aria-label={label} className={cn(
      "ds-settings-side flex gap-1 overflow-x-auto border-b border-border px-px py-2 max-sm:[&_.ds-nav-item]:flex-none max-sm:[&_.ds-nav-item]:-outline-offset-2",
      "sm:sticky sm:top-4 sm:flex-col sm:gap-0.5 sm:overflow-visible sm:border-b-0 sm:px-0 sm:pb-3",
    )}>{sidebar}</nav>
    <div className="min-w-0">{children}</div>
  </div>;
}

export function SettingsNavGroup({ heading, children }: { heading?: ReactNode; children: ReactNode }) {
  return <div className="flex gap-1 sm:flex-col sm:gap-0.5">
    {heading != null && <div className="mt-4 hidden min-h-6 items-center px-2 text-xs font-medium text-muted-foreground sm:flex">{heading}</div>}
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
  return <div data-wide={wide || undefined} className={cn(
    "ds-settings mx-auto grid gap-8 pt-6 pb-12 text-base text-foreground sm:gap-10 sm:pt-8 sm:pb-16 sm:text-sm",
    wide ? "w-full" : "w-[min(680px,100%)]",
  )}>
    <header className="ds-settings-head flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="ds-settings-title m-0 text-2xl font-semibold tracking-(--tracking-display)">{title}</h1>
        {description != null && <p className="mx-0 mt-1 mb-0 text-(--color-text-secondary) sm:text-sm/5.5">{description}</p>}
      </div>
      {actions != null && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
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
  return <section {...props} className="ds-settings-section grid min-w-0 gap-3">
    <div className="flex items-center gap-2">
      <Heading className="m-0 flex-1 text-[17px]/6 font-semibold sm:text-base">{title}</Heading>
      {action != null && <div className="flex items-center gap-2">{action}</div>}
    </div>
    {description != null && <p className="mx-0 -mt-2 mb-0 text-muted-foreground">{description}</p>}
    {children}
  </section>;
}

export const SettingsRows = Rows;

export function SettingsRow({ id, label, hint, meta, children, ...props }: Omit<ComponentPropsWithRef<"div">, "className"> & {
  label: ReactNode;
  hint?: ReactNode;
  meta?: ReactNode;
}) {
  /* The control column has one width on every row that holds a text control, so their edges line up;
     a row with only a switch or buttons sizes to its content and gives the copy the room. */
  return <Field {...props} id={id} label={label} hint={hint} layout="row"
    className="ds-row box-border min-h-15 border-border px-4 py-3 not-has-[.ds-control]:[--ds-field-side:auto] sm:min-h-14 [.ds-row+&]:border-t">
    <div className={cn(
      "flex min-h-9 flex-wrap items-center gap-2 sm:min-h-8 sm:justify-end",
      "[&>:is(.ds-control,.ds-row-control)]:w-full [&>:is(.ds-control,.ds-row-control)]:flex-auto max-sm:[&_.ds-row-control]:justify-start",
    )}>{children}</div>
    {meta != null && <div className="ds-row-meta flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]/[18px] text-muted-foreground tabular-nums sm:min-h-6 sm:text-xs [&>:last-child:not(:first-child)]:ms-auto">{meta}</div>}
  </Field>;
}

export function SettingsToolbar({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={cn(
    "flex flex-wrap items-center gap-2 [&_.ds-select]:w-auto [&>.ds-count]:ms-auto [&>.ds-search]:max-w-80 [&>.ds-search]:flex-[1_1_192px]",
    className,
  )} />;
}

/** `inline` keeps a small control beside the text on a phone, where a wide one goes below it. */
export function SettingsItem({ title, description, inline = false, children }: { title?: ReactNode; description?: ReactNode; inline?: boolean; children?: ReactNode }) {
  return <Row title={title} description={description} stackOnPhone={!inline}>{children}</Row>;
}

export function SettingsItemSkeleton({ description = true }: { description?: boolean }) {
  return <Row aria-hidden="true" data-loading="" stackOnPhone
    title={<Skeleton width="40%" height="var(--icon-sm)" />}
    description={description ? <Skeleton width="60%" height="var(--space-3)" /> : undefined} />;
}

export function SettingsStats({ items }: { items: readonly { label: string; value: string; note?: string; href?: string }[] }) {
  const { Link } = useUi();
  const stat = "grid content-start gap-1 border-border p-4 text-inherit no-underline even:border-s nth-[n+3]:border-t sm:not-first:border-s sm:nth-[n+3]:border-t-0";
  return <div className="ds-stats grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-card shadow-(--shadow-xs) sm:grid-cols-4">
    {items.map(item => {
      const content = <>
        <span className="text-2xl font-semibold tracking-(--tracking-display) tabular-nums">{item.value}</span>
        <span className="text-[13px]/[18px] text-muted-foreground sm:text-xs">{item.label}{item.note != null && <> · {item.note}</>}</span>
      </>;
      return item.href
        ? <Link key={item.label} href={item.href} className={cn(stat, "hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring")}>{content}</Link>
        : <div key={item.label} className={stat}>{content}</div>;
    })}
  </div>;
}
