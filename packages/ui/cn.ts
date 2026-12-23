import { cx, type CxOptions } from "class-variance-authority";
import { extendTailwindMerge } from "tailwind-merge";

// Without this, tailwind-merge reads the added text-2xs size as a color.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["2xs"] } } });

/** Joins class names; of two conflicting Tailwind utilities the later one stays. */
export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs));
}
