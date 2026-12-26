import type { ReactNode } from "react";

export function EmptyState({ title, heading: Heading = "h2", children, actions, icon }: {
  title: ReactNode;
  heading?: "h1" | "h2" | "h3" | "h4";
  children?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
}) {
  return <div className="ds-empty grid grid-cols-[minmax(0,1fr)] justify-items-center gap-2 px-6 py-12 text-center wrap-anywhere">
    {icon != null && <div className="mb-2 text-muted-foreground" aria-hidden="true">{icon}</div>}
    <Heading className="m-0 text-[17px]/6 font-semibold text-foreground sm:text-base">{title}</Heading>
    {children != null && <div className="max-w-[36ch] text-base text-(--color-text-secondary) sm:text-sm">{children}</div>}
    {actions != null && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
  </div>;
}
