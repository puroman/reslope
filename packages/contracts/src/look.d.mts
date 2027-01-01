export const themes: Record<"neutral" | "warm" | "cool", (gray: { L: number; C: number; H: number }) => { L: number; C: number; H: number }>;
export type InstanceTheme = keyof typeof themes;
export function markColor(accent: string): string;
export function generate(options?: { accent?: string; theme?: InstanceTheme }): {
  files: Record<"tokens.css" | "tokens.min.css" | "native.css" | "window.css" | "window-colors.json", string>;
  server: string;
  colors: string;
  contrastFailures: string[];
};
export function checkPalettes(files: Record<"tokens.css" | "native.css", string>): string[];
export function checkPairs(label: string, colors: Record<string, string>, pairs: string[][], required?: number): string[];
export function checkDesktop(tint: (color: string) => Record<string, string>): string[];
export function instanceStyles(instance?: { color?: string; theme?: InstanceTheme }): string;
export function nativeColors(native: string, system: "ios" | "android", mode: "light" | "dark"): Record<string, string>;
