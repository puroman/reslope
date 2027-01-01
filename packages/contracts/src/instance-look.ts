import { SITE_COLOR, SITE_THEME } from "./brand-card";
import type { PublicInstance } from "./instance";
import { isInstanceMark } from "./portable/mark";
import { generate, instanceStyles, themes, type InstanceTheme } from "./look.mjs";

export { isInstanceMark };

export function isInstanceColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function isInstanceTheme(value: unknown): value is InstanceTheme {
  return typeof value === "string" && Object.hasOwn(themes, value);
}

/** Also called by the deployment check in a checkout with no installed dependencies. */
export function instanceLook(color: string, theme: string, mark: string) {
  const values: Pick<PublicInstance, "color" | "theme" | "mark"> = {};
  if (color) {
    if (!isInstanceColor(color)) throw new Error("RESLOPE_INSTANCE_COLOR must be a color in #rrggbb form.");
    if (color.toLowerCase() !== SITE_COLOR) values.color = color.toLowerCase();
  }
  if (theme) {
    if (!isInstanceTheme(theme)) throw new Error("RESLOPE_INSTANCE_THEME must be neutral, warm or cool.");
    if (theme !== SITE_THEME) values.theme = theme;
  }
  if (mark) {
    if (!isInstanceMark(mark)) throw new Error("RESLOPE_INSTANCE_MARK must be one SVG path of up to 4000 characters in a 24 by 24 box.");
    values.mark = mark;
  }
  let serverTokens: string | undefined;
  if (values.theme || values.color) {
    const { server, contrastFailures } = generate({ accent: values.color, theme: values.theme });
    if (contrastFailures.length) throw new Error("RESLOPE_INSTANCE_COLOR / RESLOPE_INSTANCE_THEME: " + contrastFailures.join("\n"));
    serverTokens = server;
  }
  return { values, styles: instanceStyles(values), serverTokens };
}
