import { cva } from "class-variance-authority";
import { BrandSparkle } from "../reader/brand-mark";

const tileVariants = cva("ds-tile inline-grid flex-none place-items-center bg-zinc-900 text-brand dark:bg-zinc-800", {
  variants: {
    size: {
      sm: "size-5 rounded-md",
      lg: "size-10 rounded-[calc(var(--radius)+2px)]",
    },
  },
});

export function Tile({ label, size = "sm" }: { label?: string; size?: "sm" | "lg" }) {
  return <span className={tileVariants({ size })} data-size={size} role={label ? "img" : undefined}
    aria-label={label} aria-hidden={!label}>
    <BrandSparkle size={size === "lg" ? 20 : 12} />
  </span>;
}
