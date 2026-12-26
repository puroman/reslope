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

/** What an app's own page and the artifact in its frame say to each other. docs/API.md shows how to use it. */
export const FRAME_MESSAGES = { space: "artifact:top-space", stays: "artifact:top-stays", address: "artifact:preview-address" } as const;

// The server puts the next two into the artifact's page, each by itself.
/** Pixels at the top of the screen, or null for anything else. No phone needs as many as 200. */
export function topSpace(value: unknown): number | null {
  return typeof value === "number" && value >= 0 && value <= 200 ? value : null;
}

/** The address if it differs from the present one only in its key: the same server, mount path and artifact. */
export function renewedAddress(value: unknown, present: string): string | null {
  const key = present.lastIndexOf("~") + 1;
  return key && typeof value === "string" && value.length < 4096 && value.startsWith(present.slice(0, key))
    && /^[\w.-]+\/$/.test(value.slice(key)) ? value : null;
}
