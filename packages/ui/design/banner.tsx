import type { ReactNode } from "react";
import type { Tone } from "./chip";
import "./banner.css";

export function Banner({ title, children, icon, actions, tone = "neutral", announce }: {
  title?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  tone?: Tone;
  announce?: "polite" | "assertive";
}) {
  return <div className="ds-banner" data-tone={tone}>
    {icon != null && <span className="ds-banner-icon" aria-hidden="true">{icon}</span>}
    <div className="ds-banner-copy" role={announce === "assertive" ? "alert" : announce ? "status" : undefined}>
      {title != null && <div className="ds-banner-title">{title}</div>}
      {children}
    </div>
    {actions != null && <div className="ds-banner-actions">{actions}</div>}
  </div>;
}
