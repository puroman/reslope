import sharp from "sharp";

export const MCP_COMMENT_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

export async function prepareCommentImage(bytes: Uint8Array, mimeType: "image/png" | "image/jpeg", maxEdge: number) {
  const original = sharp(bytes, { failOn: "error", limitInputPixels: 16_000_000 });
  const size = await original.metadata();
  if (!size.width || !size.height) throw new Error("Invalid stored comment image");

  let { width, height } = size;
  let data = Buffer.from(bytes);
  // Clamp dimensions first, then allow three attempts to meet the byte budget.
  for (let pass = 0; pass <= 3; pass++) {
    const longest = Math.max(width, height);
    if (pass === 0 && longest <= maxEdge) continue;
    if (pass > 0 && data.length <= MCP_COMMENT_IMAGE_MAX_BYTES) break;
    const edge = pass === 0 ? maxEdge : Math.max(1, Math.floor(longest * Math.sqrt(MCP_COMMENT_IMAGE_MAX_BYTES / data.length) * 0.85));
    const scaled = original.clone().resize(edge, edge, { fit: "inside", withoutEnlargement: true });
    const encoded = mimeType === "image/png" ? scaled.png() : scaled.jpeg({ quality: 85 });
    const result = await encoded.toBuffer({ resolveWithObject: true });
    data = Buffer.from(result.data);
    ({ width, height } = result.info);
  }
  if (data.length > MCP_COMMENT_IMAGE_MAX_BYTES) throw new Error("Comment image exceeds the response budget");
  const resized = width !== size.width || height !== size.height;
  return { data, image: { width, height, mimeType, byteSize: data.length, resized } };
}
