import { instanceIcons } from "@reslope/contracts/icons";
import type { PublicInstance } from "@reslope/contracts/instance";
import sharp from "sharp";
import { ico } from "./ico";

const png = (svg: string) => sharp(Buffer.from(svg)).png().toBuffer();

async function render(path: string, instance: PublicInstance & { mark: string }) {
  const icons = instanceIcons(instance);
  switch (path) {
    case "/icon.svg": return Buffer.from(icons.iconSvg);
    case "/favicon.ico": return ico(await Promise.all([16, 32, 48].map(async size => ({ size, data: await png(icons.small(size)) }))));
    case "/icon.png": return png(icons.square(256));
    case "/apple-icon.png": return png(icons.square(180));
    case "/launch/icons/reslope-192.png": return png(icons.square(192));
    case "/launch/icons/reslope-512.png": return png(icons.square(512));
  }
}

/** What shows the mark. The other files are the same for every installation. */
export const markedIcons = new Set(["/icon.svg", "/favicon.ico", "/icon.png", "/apple-icon.png", "/launch/icons/reslope-192.png", "/launch/icons/reslope-512.png"]);

// Keep at most one rasterization per size for the current installation.
export function iconCache() {
  const files = new Map<string, Promise<Buffer | undefined>>();
  let previous = "";
  return (path: string, instance?: PublicInstance) => {
    if (!instance?.mark) return;
    const key = JSON.stringify([instance.mark, instance.color, instance.displayName]);
    if (previous !== key) {
      files.clear();
      previous = key;
    }
    const file = files.get(path) ?? render(path, { ...instance, mark: instance.mark });
    files.set(path, file);
    return file;
  };
}
