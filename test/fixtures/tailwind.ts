import path from "node:path";
import tailwindcss from "@tailwindcss/vite";

const theme = path.resolve("apps/web/src/tailwind.css");

/** Vite plugins that give a fixture page the app's Tailwind classes. The web entry imports them there. */
export const tailwind = (entry: string) => [tailwindcss(), {
  name: "fixture-tailwind",
  enforce: "pre" as const,
  transform: (code: string, id: string) => id === path.resolve(entry) ? `import ${JSON.stringify(theme)};\n${code}` : undefined,
}];
