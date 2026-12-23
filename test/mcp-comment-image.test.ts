import { expect, it } from "vitest";
import sharp from "sharp";
import { MCP_COMMENT_IMAGE_MAX_BYTES, prepareCommentImage } from "@/lib/mcp/comment-image";

it.each([[8192, 100, 1568, 19], [100, 8192, 19, 1568]])(
  "fits a transparent %i by %i screenshot without altering the upload", async (width, height, w, h) => {
    const input = await sharp({ create: { width, height, background: "#ff000080", channels: 4 } }).png().toBuffer();
    const snapshot = Buffer.from(input);
    const { data, image } = await prepareCommentImage(input, "image/png", 1568);
    expect(input.equals(snapshot)).toBe(true);
    expect(image).toMatchObject({ resized: true, width: w, height: h, byteSize: data.byteLength });
    expect(await sharp(data).metadata()).toMatchObject({ hasAlpha: true, width: w, height: h });
  });

it("passes through a small photograph byte for byte", async () => {
  const input = await sharp({ create: { width: 3, height: 2, channels: 3, background: "red" } }).jpeg().toBuffer();
  const { data, image } = await prepareCommentImage(input, "image/jpeg", 1568);
  expect(data).toEqual(input);
  expect(image).toMatchObject({ resized: false, width: 3, height: 2 });
});

it("reduces a noisy PNG below the byte limit even when its edges already fit", async () => {
  const side = 1300;
  const pixels = Buffer.alloc(side * side * 3);
  let state = 93;
  for (let i = 0; i < pixels.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    pixels[i] = state & 255;
  }
  const source = await sharp(pixels, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer();
  expect(source.length).toBeGreaterThan(MCP_COMMENT_IMAGE_MAX_BYTES);
  const { image, data } = await prepareCommentImage(source, "image/png", 4096);
  expect(data.length).toBeLessThanOrEqual(MCP_COMMENT_IMAGE_MAX_BYTES);
  expect(image.width).toBeLessThan(side);
  expect(image.height).toBe(image.width);
});
