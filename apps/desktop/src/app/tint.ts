type Color = [red: number, green: number, blue: number];
const black: Color = [0, 0, 0], white: Color = [255, 255, 255];

const parse = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as Color;
const write = (color: Color) => "#" + color.map(part => part.toString(16).padStart(2, "0")).join("");
/** `share` of `over` on `under`. */
const mix = (under: Color, over: Color, share: number) => under.map((part, at) => Math.round(part + (over[at] - part) * share)) as Color;

/** As WCAG 2 defines it. */
function light(color: Color) {
  const [red, green, blue] = color.map(part => part / 255).map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
  return .2126 * red + .7152 * green + .0722 * blue;
}
function between(a: Color, b: Color) {
  const [low, high] = [light(a), light(b)].sort((a, b) => a - b);
  return (high + .05) / (low + .05);
}
export const contrast = (a: string, b: string) => between(parse(a), parse(b));

/** The part of the strip that is one surface with the menu below it: the menu's usual colour, with a little of what is under it. CSS, for the strip and for the page, which have the same `--card`. */
export const tab = (background?: string) => background ? `color-mix(in oklab, var(--card) 90%, ${background})` : "var(--card)";

/** The colours of the strip on a background that an artifact has chosen. All text has a contrast of at least 4.5:1, also under the pointer. */
export function tint(background: string) {
  const under = parse(background), [text, other] = between(under, black) >= between(under, white) ? [black, white] : [white, black];
  // On a middle colour the text needs all the contrast that there is, and then a button goes the other way.
  const button = (share: number) => {
    const next = mix(under, text, share);
    return between(next, text) >= 4.5 ? next : mix(under, other, share);
  };
  const hover = button(.08), press = button(.14);
  const quiet = [.3, .2, .1, 0].map(share => mix(text, under, share)).find(color => [under, hover, press].every(part => between(part, color) >= 4.5)) ?? text;
  return { back: background, text: write(text), quiet: write(quiet), line: write(mix(under, text, .14)), hover: write(hover), press: write(press) };
}
