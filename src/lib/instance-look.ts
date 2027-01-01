import { SITE_COLOR, SITE_THEME } from "@reslope/contracts/brand-card";
import { isInstanceColor, isInstanceMark, isInstanceTheme, type PublicInstance } from "@reslope/contracts/instance";
import { generate, instanceStyles } from "@reslope/contracts/look";
import tokens from "./server-tokens.generated.json" with { type: "json" };

type Look = {
  values: Pick<PublicInstance, "color" | "theme" | "mark">;
  styles: string;
  comment: typeof tokens.comment;
};

// Validate before listening. Reuse the checked palette for every page of this installation.
let last: { color: string; theme: string; mark: string; look: Look } | undefined;
export function instanceLook(color: string, theme: string, mark: string): Look {
  if (last && last.color === color && last.theme === theme && last.mark === mark) return last.look;
  const values: Look["values"] = {};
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
  let comment = tokens.comment;
  if (values.theme || values.color) {
    const { server, contrastFailures } = generate({ accent: values.color, theme: values.theme });
    if (contrastFailures.length) throw new Error("RESLOPE_INSTANCE_COLOR / RESLOPE_INSTANCE_THEME: " + contrastFailures.join("\n"));
    comment = JSON.parse(server).comment;
  }
  const look = { values, styles: instanceStyles(values), comment };
  last = { color, theme, mark, look };
  return look;
}
