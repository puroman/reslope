import { BadRequestError } from "@/lib/errors";
import { CHUNK_BYTES, writeBinaryChunk } from "@/lib/application/staged-upload";

export { CHUNK_BYTES, cancelUpload, commitUpload, assembleArchive } from "@/lib/application/staged-upload";

export function decodeChunk(value: string) {
  if (value.length % 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(value)) throw new BadRequestError("Invalid base64");
  const bytes = Buffer.from(value, "base64");
  if (bytes.length > CHUNK_BYTES) throw new BadRequestError(`Chunk exceeds ${CHUNK_BYTES} bytes`);
  return bytes;
}

export async function writeFileChunk(request: Request, id: string, path: string, index: number, encoded: string, final: boolean) {
  return writeBinaryChunk(request, id, path, index, decodeChunk(encoded), final);
}
