import { useCSSVariable } from "uniwind";

const names = ["background", "foreground", "card", "primary", "primary-foreground", "muted-foreground", "border", "bg-active",
  "text-secondary", "accent-text", "success", "warning-foreground", "destructive", "destructive-foreground", "grouped", "tone", "sheet",
  "tooltip", "on-tooltip", "avatar-0", "avatar-1", "avatar-2", "avatar-3", "avatar-4", "avatar-5", "avatar-6", "avatar-7", "on-avatar"] as const;

export type Colors = Record<(typeof names)[number], string>;

/** The theme's colors by the names in `native.css`, for a system's own part, which takes a color and no class.
    They follow light and dark. */
export function useColors(): Colors {
  const values = useCSSVariable(names.map(name => `--color-${name}`));
  return Object.fromEntries(names.map((name, index) => [name, values[index]])) as Colors;
}
