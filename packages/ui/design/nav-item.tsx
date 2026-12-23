import { cn } from "@reslope/ui/cn";
import { cva } from "class-variance-authority";
import { ChevronDown } from "lucide-react";
import type { ComponentProps, ComponentPropsWithRef, ReactNode } from "react";
import { useUi } from "../runtime";

type ItemContent = { icon?: ReactNode; trailing?: ReactNode };

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";
const buttonReset = "cursor-pointer appearance-none border-0 bg-transparent font-sans disabled:cursor-not-allowed";

const navItemVariants = cva(
  ["ds-nav-item group/item box-border flex min-h-9 items-center gap-2 rounded-lg px-2 py-0 text-base no-underline sm:min-h-7 sm:text-sm", focusRing],
  {
    variants: {
      current: {
        true: "bg-card font-medium text-foreground shadow-[0_0_0_1px_var(--border),var(--shadow-xs)] dark:bg-(--color-bg-active) dark:shadow-none",
        false: "font-normal text-(--color-text-secondary) hover:bg-foreground/4 hover:text-foreground",
      },
    },
  },
);

/* A count shows on the current item, on keyboard focus and while the pointer is over the group. */
const quietCount = [
  "[&_.ds-count]:transition-opacity [&_.ds-count]:duration-(--duration-instant) [&_.ds-count]:ease-linear [@media(hover:hover)]:[&_.ds-count]:opacity-0",
  "group-hover/nav:[&_.ds-count]:opacity-100 group-focus-visible/item:[&_.ds-count]:opacity-100",
];

function ItemContent({ icon, trailing, current, children }: ItemContent & { current: boolean; children?: ReactNode }) {
  return <>
    {icon != null && <span aria-hidden="true" className={cn("inline-flex flex-none", current ? "text-(--color-text-secondary)" : "text-muted-foreground")}>{icon}</span>}
    <span className="min-w-0 flex-auto truncate">{children}</span>
    {trailing != null && <span className={cn("ms-auto inline-flex flex-none items-center gap-1", !current && quietCount)}>{trailing}</span>}
  </>;
}

export function NavItem({ icon, trailing, children, className, ...props }: ComponentProps<ReturnType<typeof useUi>["Link"]> & ItemContent) {
  const { Link } = useUi();
  const mark = props["aria-current"];
  const current = mark === "page" || mark === "true" || mark === true;
  return <Link title={typeof children === "string" ? children : undefined} {...props} className={cn(navItemVariants({ current }), className)}>
    <ItemContent icon={icon} trailing={trailing} current={current}>{children}</ItemContent>
  </Link>;
}

export function NavButton({ icon, trailing, children, current = false, className, type = "button", ...props }: Omit<ComponentPropsWithRef<"button">, "className"> & ItemContent & {
  current?: boolean;
  className?: string;
}) {
  return <button {...props} type={type} aria-current={current ? "true" : undefined}
    className={cn("ds-nav-button w-full text-start", buttonReset, navItemVariants({ current }), className)}>
    <ItemContent icon={icon} trailing={trailing} current={current}>{children}</ItemContent>
  </button>;
}

export function NavGroup({ id, heading, actions, folded = false, onToggleFold, children }: {
  id?: string;
  heading?: ReactNode;
  actions?: ReactNode;
  folded?: boolean;
  onToggleFold?: () => void;
  children: ReactNode;
}) {
  return <div className="ds-nav-group group/nav grid gap-0.5 [&+&]:mt-3" data-folded={folded || undefined}>
    {heading != null && <div className={cn(
      "flex min-h-7 items-center justify-between px-2 text-[13px]/[18px] font-medium text-muted-foreground sm:min-h-6 sm:text-xs",
      "[@media(hover:hover)]:[&_.ds-button]:opacity-0 group-hover/nav:[&_.ds-button]:opacity-100 [&_.ds-button:focus-visible]:opacity-100",
    )}>
      {onToggleFold
        ? <button type="button" aria-expanded={!folded} aria-controls={id} onClick={onToggleFold}
          className={cn("ds-nav-fold group/fold inline-flex min-w-0 items-center gap-1 rounded-sm p-0 text-start text-[13px]/[18px] font-medium text-inherit hover:text-(--color-text-secondary) sm:text-xs", buttonReset, focusRing)}>
          {/* The caret follows the label, so every label starts on the icons' edge. */}
          {heading}<ChevronDown aria-hidden="true" className={cn(
            "size-3.5 transition-[rotate,opacity] duration-(--duration-fast) ease-out",
            folded ? "-rotate-90" : "[@media(hover:hover)]:opacity-0 group-hover/nav:opacity-100 group-focus-visible/fold:opacity-100",
          )} />
        </button>
        : <span>{heading}</span>}
      {actions}
    </div>}
    <div id={id} className="grid gap-0.5">{children}</div>
  </div>;
}
