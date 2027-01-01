/** Every picture of the app on the site, in CSS pixels. `pictures.mts` takes them from the running app and stops when one has
 *  another size. The page never shows one wider than `most`, so the file has no more than twice that. `corner` is the radius that the app itself draws, so that the page can cut the picture along it. */
export const PICTURES = {
  "desktop-library": { size: [1080, 690], corner: 12, most: 860 },
  "desktop-apps": { size: [1080, 690], corner: 12, most: 860 },
  "desktop-games": { size: [1080, 690], corner: 12, most: 860 },
  "desktop-dashboards": { size: [1080, 690], corner: 12, most: 860 },
  "desktop-templates": { size: [1080, 690], corner: 12, most: 860 },
  "desktop-docs": { size: [1080, 690], corner: 12, most: 860 },
  "web-library": { size: [390, 640], corner: 20 },
  "web-apps": { size: [390, 640], corner: 20 },
  "web-games": { size: [390, 640], corner: 20 },
  "web-dashboards": { size: [390, 640], corner: 20 },
  "web-templates": { size: [390, 640], corner: 20 },
  "web-docs": { size: [390, 640], corner: 20 },
  "phone-ios": { size: [393, 760], corner: 47, most: 248 },
  "phone-android": { size: [393, 760], corner: 47, most: 248 },
  "phone-library": { size: [393, 760], corner: 47, most: 248 },
  "phone-apps": { size: [393, 760], corner: 47, most: 248 },
  "phone-games": { size: [393, 760], corner: 47, most: 248 },
  "phone-dashboards": { size: [393, 760], corner: 47, most: 248 },
  "phone-templates": { size: [393, 760], corner: 47, most: 248 },
  "phone-docs": { size: [393, 760], corner: 47, most: 248 },
  reader: { size: [1240, 780], corner: 12, most: 860 },
  templates: { size: [1240, 780], corner: 12, most: 860 },
  search: { size: [1240, 780], corner: 12, most: 860 },
  comments: { size: [360, 389], corner: 14 },
  share: { size: [480, 472], corner: 14 },
  live: { size: [400, 780], corner: 14 },
  allow: { size: [560, 640], corner: 14 },
} as const satisfies Record<string, { size: readonly [width: number, height: number]; corner: number; most?: number }>;

/** The painted slopes, in two widths: a phone and a plain screen take the small one. */
export const SCENES = ["noon", "dawn", "dusk", "night"] as const, SMALL = 1200, LARGE = 2000;
export type SceneName = (typeof SCENES)[number];
export const sceneFile = (name: SceneName, width = LARGE) => `img/${name}${width === LARGE ? "" : "-" + width}.webp`;

export type Picture = keyof typeof PICTURES;
export type Theme = "light" | "dark";
export const pictureFile = (name: Picture, theme: Theme) => `img/${name}-${theme}.webp`;
