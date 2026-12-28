/** An image on its way to the server. */
export interface Upload {
  id: string;
  name: string;
  /** How much was sent. At 100 the server still has to process it. */
  percent: number;
  problem: "image_too_large" | "image_invalid" | "image_limit" | "failed" | null;
  /** The images that were chosen after this one and are there already. */
  ahead: string[];
}

export const MOST_IMAGES = 4;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MOST_BYTES = 5 * 1024 * 1024;

/** Images that are there and those on their way, in the order in which they were chosen. */
export function inOrder<T extends { id: string }>(images: T[], uploads: Upload[]): (T | Upload)[] {
  const left = [...uploads];
  return [...images.flatMap(image => [...left.splice(0, left.filter(({ ahead }) => ahead.includes(image.id)).length), image]), ...left];
}

/** Takes the files that may still join a comment which has some images already, and says why others were left out. */
export function pickImages(files: File[], present: number) {
  const usable = files.filter(({ type, size }) => IMAGE_TYPES.includes(type) && size <= MOST_BYTES);
  const accepted = usable.slice(0, Math.max(0, MOST_IMAGES - present));
  const refusal = accepted.length < usable.length ? "count" as const : usable.length < files.length ? "file" as const : null;
  return { accepted, refusal };
}
