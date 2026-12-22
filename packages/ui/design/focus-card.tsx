import type { ReactNode } from "react";
import { Tile } from "./tile";
import "./focus-card.css";

export function FocusCard({ title, description, glyph, children, context, titleId, size = "compact" }: {
  title: ReactNode;
  titleId?: string;
  context?: ReactNode;
  description?: ReactNode;
  glyph?: ReactNode;
  children?: ReactNode;
  size?: "compact" | "wide" | "form";
}) {
  return <section className="ds-focus-surface" aria-labelledby={titleId}>
    <div className="ds-focus-card" data-size={size}>
      {glyph == null ? <Tile size="lg" /> : <span className="ds-focus-glyph" aria-hidden="true">{glyph}</span>}
      <header className="ds-focus-heading">
        {context != null && <span className="ds-focus-context">{context}</span>}
        <h1 id={titleId}>{title}</h1>
        {description != null && <p>{description}</p>}
      </header>
      {children}
    </div>
  </section>;
}
