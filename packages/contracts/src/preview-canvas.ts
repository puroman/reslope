export const ARTIFACT_CANVAS_FIELD = "__artifactCanvas";

const RGB = /^rgba?\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*(?:,|\/)\s*(0|1|0?\.\d+))?\s*\)$/;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function canvasColorFromMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || raw.length > 32 || raw.toLowerCase() === "transparent") return null;
  const rgb = RGB.exec(raw);
  if (rgb) {
    const channels = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (channels.some((channel) => channel > 255)) return null;
    if (rgb[4] !== undefined && Number(rgb[4]) === 0) return null;
    return raw;
  }
  if (!HEX.test(raw)) return null;
  const digits = raw.slice(1);
  const alpha = digits.length === 4 ? digits[3] + digits[3] : digits.length === 8 ? digits.slice(6) : "ff";
  if (alpha.toLowerCase() === "00") return null;
  return raw;
}
