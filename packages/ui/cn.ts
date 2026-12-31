import { cx, type CxOptions } from "class-variance-authority";
import { extendTailwindMerge } from "tailwind-merge";

// Without this, tailwind-merge reads the sizes that tailwind.css adds as colors, and does not know its corners.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["2xs", "note", "md", "title"], radius: ["box", "group"] } } });

/** Joins class names; of two conflicting Tailwind utilities the later one stays. */
export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs));
}
