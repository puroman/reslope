import { generate, type InstanceLook } from "@reslope/client";
import { nativeColors } from "@reslope/contracts/look";
import { useIsFocused } from "expo-router";
import { useLayoutEffect } from "react";
import { Platform } from "react-native";
import { useData, type Library } from "@/data";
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

/** Uniwind accepts literal colors at runtime. The generator's translucent mixes
    are a single color over transparent, so the percentage is its alpha. */
export function phonePalette(look: InstanceLook, system: "ios" | "android") {
  const { files } = generate({ accent: look.color, theme: look.theme });
  const variables = (mode: "light" | "dark") => Object.fromEntries(
    Object.entries(nativeColors(files["native.css"], system, mode)).map(([name, value]) => [
      `--color-${name}`, value.replace(/^color-mix\(in oklch, (oklch\([^)]+)\) (\d+%), transparent\)$/, "$1 / $2)"),
    ]));
  return { light: variables("light"), dark: variables("dark") };
}

const defaults = {}, palettes = {
  ios: new WeakMap<InstanceLook, ReturnType<typeof phonePalette>>(),
  android: new WeakMap<InstanceLook, ReturnType<typeof phonePalette>>(),
};
let applied: InstanceLook = defaults, owner = 0;
function apply(look: InstanceLook = defaults) {
  if (applied === look) return;
  const system = Platform.OS === "ios" ? "ios" : "android";
  const palette = palettes[system].get(look) ?? phonePalette(look, system);
  palettes[system].set(look, palette);
  applied = look;
  for (const mode of ["light", "dark"] as const) Uniwind.updateCSSVariables(mode, palette[mode]);
}

/** Only the focused screen owns the palette. A reader opened from a notification,
    a copy or a shortcut can belong to a different account than the library below. */
export function useLibraryLook(library?: Library) {
  const { accounts } = useData(), focused = useIsFocused();
  const look = library && accounts.looks?.get(library.baseUrl);
  useLayoutEffect(() => {
    if (!focused) return;
    owner++;
    apply(look);
  }, [focused, look]);
  useLayoutEffect(() => {
    // The next screen of the same server takes over at once. Without this the whole palette would change twice.
    if (focused) return () => {
      const mine = owner;
      queueMicrotask(() => { if (owner === mine) apply(); });
    };
  }, [focused]);
}

/** Space for what takes a number and no class, in the steps of `p-4` and `gap-2`. */
export const spaceStep = (steps: number) => 4 * steps;

/** How long something takes, as `--duration-fast`, `-base` and `-slow` of the web, and the spring of what follows a finger. */
export const motion = { fast: 140, base: 180, slow: 240, spring: { mass: 1, stiffness: 340, damping: 30 } } as const;

/** How much is left of what cannot be pressed now, and of the quieter words on glass, whose color follows the page behind it. */
export const seen = { disabled: 0.64, quiet: 0.72 } as const;
