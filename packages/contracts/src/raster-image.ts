export const RASTER_PREVIEW_HEADER = "x-reslope-preview-key";

// Raster formats carried by the preview. SVG uses the regular sandboxed resource path.
export const rasterTypes: Readonly<Record<string, string>> = Object.freeze({
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon",
});

export function rasterMediaType(path: string): string | undefined {
  const extension = path.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase();
  return extension ? rasterTypes[extension] : undefined;
}
