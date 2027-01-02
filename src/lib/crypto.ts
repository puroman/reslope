import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256hex = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const secret = (size: number) => randomBytes(size).toString("base64url");

export function safeEqual(left: string, right: string) {
  const bytes = Buffer.from(left);
  return bytes.byteLength === Buffer.byteLength(right) && timingSafeEqual(bytes, Buffer.from(right));
}
