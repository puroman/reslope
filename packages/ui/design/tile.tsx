import { cn } from "../cn";
import { cva } from "class-variance-authority";
import { BrandSparkle } from "../reader/brand-mark";

const tileVariants = cva("ds-tile inline-grid flex-none place-items-center bg-foreground text-brand dark:bg-(--color-bg-active)", {
  variants: {
    size: {
      sm: "size-5 rounded-md",
      md: "size-7 rounded-md",
      lg: "size-10 rounded-box",
    },
    round: { true: "rounded-full" },
  },
});

export function Tile({ label, size = "sm", round }: { label?: string; size?: "sm" | "md" | "lg"; round?: boolean }) {
  return <span className={cn(tileVariants({ size, round }))} data-size={size} role={label ? "img" : undefined}
    aria-label={label} aria-hidden={!label}>
    <BrandSparkle size={{ sm: 14, md: 16, lg: 24 }[size]} />
  </span>;
}
