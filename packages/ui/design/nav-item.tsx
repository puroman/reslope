import { cn } from "@reslope/ui/cn";
import { cva } from "class-variance-authority";
import { ChevronDown } from "lucide-react";
import type { ComponentProps, ComponentPropsWithRef, ReactNode } from "react";
import { useUi } from "../runtime";
import { focusRing } from "./control-classes";

type ItemContent = { icon?: ReactNode; trailing?: ReactNode };

const buttonReset = "cursor-pointer appearance-none border-0 bg-transparent font-sans disabled:cursor-not-allowed";

const navItemVariants = cva(
  ["ds-nav-item group/item box-border flex min-h-9 items-center gap-2 rounded-lg px-2 py-0 text-base no-underline sm:min-h-7 sm:text-sm pointer-coarse:min-h-11", focusRing],
  {
    variants: {
      current: {
        true: "bg-foreground/7 font-medium text-foreground",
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
    {icon != null && <span aria-hidden="true" className={cn("ds-nav-icon inline-flex min-w-5 flex-none justify-center", current ? "text-(--color-text-secondary)" : "text-muted-foreground")}>{icon}</span>}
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

export function NavGroup({ id, heading, actions, summary, folded = false, onToggleFold, children }: {
  id?: string;
  heading?: ReactNode;
  actions?: ReactNode;
  /** Stands for the rows while they are folded away, such as their number. */
  summary?: ReactNode;
  folded?: boolean;
  onToggleFold?: () => void;
  children: ReactNode;
}) {
  return <div className="ds-nav-group group/nav grid grid-cols-[minmax(0,1fr)] gap-0.5 [&+&]:mt-3" data-folded={folded || undefined}>
    {heading != null && <div className="flex min-h-7 items-center justify-between text-note font-medium text-muted-foreground sm:text-xs">
      {onToggleFold
        ? <button type="button" aria-expanded={!folded} aria-controls={id} onClick={onToggleFold}
          className={cn("ds-nav-fold box-border flex min-h-9 min-w-0 flex-auto items-center gap-2 rounded-lg px-2 py-0 text-start text-note font-medium text-inherit hover:bg-foreground/4 hover:text-foreground sm:min-h-7 sm:text-xs pointer-coarse:min-h-11", buttonReset, focusRing)}>
          <span className="min-w-0 flex-auto truncate">{heading}</span>
          {folded && summary}
          <ChevronDown aria-hidden="true" className={cn(
            "size-3.5 flex-none transition-[rotate] duration-(--duration-fast) ease-out",
            folded && "-rotate-90 rtl:rotate-90",
          )} />
        </button>
        : <span className="ps-2">{heading}</span>}
      {actions}
    </div>}
    <div id={id} className={folded ? "hidden" : "grid grid-cols-[minmax(0,1fr)] gap-0.5"}>{children}</div>
  </div>;
}
