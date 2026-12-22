import { ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useUi } from "../runtime";
import { Pressable } from "./pressable";
import "./nav-item.css";

type ItemContent = { icon?: ReactNode; trailing?: ReactNode };

function ItemContent({ icon, trailing, children }: ItemContent & { children?: ReactNode }) {
  return <>
    {icon != null && <span aria-hidden="true" className="ds-nav-icon">{icon}</span>}
    <span className="ds-nav-label">{children}</span>
    {trailing != null && <span className="ds-nav-trailing">{trailing}</span>}
  </>;
}

export function NavItem({ icon, trailing, children, className, ...props }: ComponentProps<ReturnType<typeof useUi>["Link"]> & ItemContent) {
  const { Link } = useUi();
  return <Link title={typeof children === "string" ? children : undefined} {...props} className={className ? `ds-nav-item ${className}` : "ds-nav-item"}>
    <ItemContent icon={icon} trailing={trailing}>{children}</ItemContent>
  </Link>;
}

export function NavButton({ icon, trailing, children, current, className, ...props }: Omit<ComponentProps<typeof Pressable>, "className"> & ItemContent & {
  current?: boolean;
  className?: string;
}) {
  return <Pressable {...props} aria-current={current ? "true" : undefined}
    className={className ? `ds-nav-item ds-nav-button ${className}` : "ds-nav-item ds-nav-button"}>
    <ItemContent icon={icon} trailing={trailing}>{children}</ItemContent>
  </Pressable>;
}

export function NavGroup({ id, heading, actions, folded = false, onToggleFold, children }: {
  id?: string;
  heading?: ReactNode;
  actions?: ReactNode;
  folded?: boolean;
  onToggleFold?: () => void;
  children: ReactNode;
}) {
  return <div className="ds-nav-group" data-folded={folded || undefined}>
    {heading != null && <div className="ds-nav-heading">
      {onToggleFold
        ? <Pressable className="ds-nav-fold" aria-expanded={!folded} aria-controls={id} onClick={onToggleFold}>
          {heading}<ChevronDown aria-hidden="true" className="ds-nav-fold-icon" />
        </Pressable>
        : <span>{heading}</span>}
      {actions}
    </div>}
    <div id={id} className="ds-nav-items">{children}</div>
  </div>;
}
