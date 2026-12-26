/** Like `fetch`, but it takes no `Request`. */
export type Send = (address: string | URL, init?: RequestInit) => Promise<Response>;

/** The whole answer, or `undefined` as soon as it is longer than that. */
export async function readBytes({ body }: Pick<Response, "body">, size: number) {
  const reader = body?.getReader(), parts: Uint8Array[] = [];
  let length = 0;
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    length += part.value.byteLength;
    if (length > size) return;
    parts.push(part.value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}
