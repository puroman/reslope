import { BrandSparkle } from "../reader/brand-mark";
import "./tile.css";

export function Tile({ label, size = "sm" }: { label?: string; size?: "sm" | "lg" }) {
  return <span className="ds-tile" data-size={size} role={label ? "img" : undefined}
    aria-label={label} aria-hidden={!label}>
    <BrandSparkle size={size === "lg" ? 20 : 12} />
  </span>;
}
