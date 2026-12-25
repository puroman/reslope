export class PayloadTooLargeError extends Error {
  readonly statusCode = 413;
  /** `limit` is set when the address accepts less than an upload. */
  constructor(message = "The upload is too large", readonly limit?: number) { super(message); this.name = "PayloadTooLargeError"; }
}

export function overflow(max: number, inline: number) {
  if (max !== inline) return new PayloadTooLargeError(`The request body exceeds ${max} bytes`, max);
  const amount = `${inline / 1048576} MiB (${inline} bytes)`;
  return new PayloadTooLargeError(`The request body exceeds the per-request limit ${amount}. Reduce the request size. ` +
    "For large project uploads, use the chunked upload workflow documented in /for-agents.md; source edits must fit within this limit.");
}

export function checkLength(header: string | null, max: number, inline = max) {
  const bytes = Number.parseInt(header ?? "", 10);
  if (Number.isFinite(bytes) && bytes > max) throw overflow(max, inline);
}

export function expectedVersion(query: URLSearchParams) {
  const id = query.get("expected_version")?.trim();
  if (!id) return {};
  if (id.length > 4 && id.startsWith("ver_")) return { value: id };
  return { problem: {
    error: "expected_version must be a version id (the string starting with ver_), not a version number or anything else. Use the x-artifact-version header from the export response.",
    code: "expected_version_not_an_id",
  } };
}
