import type { ReactElement, ReactNode } from "react";
import { useUi } from "../runtime";
import "./card.css";

type CardLink = (props: { className: string; children: ReactNode }) => ReactElement;

export function Card({ title, href, cover, meta, actions, leading, selected, renderLink }: {
  title: ReactNode;
  href?: string;
  cover: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  selected?: boolean;
  renderLink?: CardLink;
}) {
  const { Link } = useUi();
  const summary = <>
    <div className="ds-card-cover">{cover}</div>
    <div className="ds-card-title">{title}</div>
  </>;
  const className = "ds-card-summary";
  return <article className="ds-card" data-selected={selected || undefined}>
    {renderLink ? renderLink({ className, children: summary })
      : href != null ? <Link className={className} href={href}>{summary}</Link> : <div className={className}>{summary}</div>}
    {meta != null && <div className="ds-card-meta">{meta}</div>}
    {leading != null && <div className="ds-card-leading">{leading}</div>}
    {actions != null && <div className="ds-card-actions">{actions}</div>}
  </article>;
}
