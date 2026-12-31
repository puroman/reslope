import { cn } from "../cn";
import { cva } from "class-variance-authority";
import { BrandSparkle } from "../reader/brand-mark";

const tileVariants = cva("ds-tile inline-grid flex-none place-items-center bg-zinc-900 text-brand dark:bg-zinc-800", {
  variants: {
    size: {
      sm: "size-5 rounded-md",
      md: "size-7 rounded-md",
      lg: "size-10 rounded-[calc(var(--radius)+2px)]",
    },
    round: { true: "rounded-full" },
  },
});

export function Tile({ label, size = "sm", round }: { label?: string; size?: "sm" | "md" | "lg"; round?: boolean }) {
  return <span className={cn(tileVariants({ size, round }))} data-size={size} role={label ? "img" : undefined}
    aria-label={label} aria-hidden={!label}>
    <BrandSparkle size={{ sm: 12, md: 15, lg: 20 }[size]} />
  </span>;
}
