import { Uniwind, useCSSVariable } from "uniwind";

const names = ["background", "foreground", "card", "primary", "primary-foreground", "muted-foreground", "border", "bg-active",
  "text-secondary", "accent-text", "success", "warning-foreground", "destructive", "destructive-foreground", "grouped", "tone", "sheet",
  "tooltip", "on-tooltip", "avatar-0", "avatar-1", "avatar-2", "avatar-3", "avatar-4", "avatar-5", "avatar-6", "avatar-7", "on-avatar", "paper", "ink", "on-light", "glass", "drawer-near", "drawer-far", "drawer-solid"] as const;

export type Colors = Record<(typeof names)[number], string>;

/** The theme's colors by the names in `native.css`, for a system's own part, which takes a color and no class.
    They follow light and dark. */
export function useColors(): Colors {
  const values = useCSSVariable(names.map(name => `--color-${name}`));
  return Object.fromEntries(names.map((name, index) => [name, values[index]])) as Colors;
}

/** A color that is the same in light and dark, for what is no component or draws on a page. */
export const fixedColor = (name: "paper" | "ink" | "mark" | "brand") => String(Uniwind.getCSSVariable(`--color-${name}`));

/** A type step of `native.css` for a system's own part. There a text takes no style from the part around it. Ask while something is drawn:
    before that the styles are not there. */
export const typeStep = (step: "2xs" | "sm" | "md" | "base" | "lg" | "xl" | "sheet-title") => {
  const [fontSize, lineHeight] = ["", "--line-height"].map(end => Number(Uniwind.getCSSVariable(`--text-${step}${end}`))) as [number, number];
  return { fontSize, lineHeight };
};

export const corner = (name: "sm" | "lg" | "panel") => Number(Uniwind.getCSSVariable(`--radius-${name}`));

/** Space for what takes a number and no class, in the steps of `p-4` and `gap-2`. */
export const spaceStep = (steps: number) => 4 * steps;

/** How long something takes, as `--duration-fast`, `-base` and `-slow` of the web, and the spring of what follows a finger. */
export const motion = { fast: 140, base: 180, slow: 240, spring: { mass: 1, stiffness: 340, damping: 30 } } as const;

/** How much is left of what cannot be pressed now, and of the quieter words on glass, whose color follows the page behind it. */
export const seen = { disabled: 0.64, quiet: 0.72 } as const;
