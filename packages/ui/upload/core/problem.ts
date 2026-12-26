export interface QuotaDetails { kind: "sites" | "bytes"; limit: number; used: number; requested: number }

/**
 * Why an upload stopped. After "unknown" the server may still have published it, so the same upload must be
 * repeated under its old key. After every other kind nothing was published.
 */
export class UploadProblem extends Error {
  constructor(readonly kind: "access" | "conflict" | "quota" | "refused" | "unknown", message: string, readonly quota?: QuotaDetails) {
    super(message);
  }
}

/** API responses are untrusted: check the numbers before showing them. */
export function quotaDetails(data: Record<string, unknown>): QuotaDetails | undefined {
  const { kind, limit, used, requested } = (data.details ?? {}) as Record<string, unknown>;
  const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (data.code !== "quota_exceeded" || (kind !== "sites" && kind !== "bytes") || !amount(limit) || !amount(used) || !amount(requested)) return;
  return { kind, limit, used, requested };
}
