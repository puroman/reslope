import "./dot.css";

export function Dot({ label }: { label?: string }) {
  return <span className="ds-dot" role={label ? "img" : undefined} aria-label={label} aria-hidden={!label} />;
}
