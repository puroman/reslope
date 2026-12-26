/** An image on its way to the server. */
export interface Upload {
  id: string;
  name: string;
  /** How much was sent. At 100 the server still has to process it. */
  percent: number;
  problem: "image_too_large" | "image_invalid" | "image_limit" | "failed" | null;
}

export const MOST_IMAGES = 4;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MOST_BYTES = 5 * 1024 * 1024;

/** Takes the files that may still join a comment which has some images already, and says why others were left out. */
export function pickImages(files: File[], present: number) {
  const usable = files.filter(({ type, size }) => IMAGE_TYPES.includes(type) && size <= MOST_BYTES);
  const accepted = usable.slice(0, Math.max(0, MOST_IMAGES - present));
  const refusal = accepted.length < usable.length ? "count" as const : usable.length < files.length ? "file" as const : null;
  return { accepted, refusal };
}
