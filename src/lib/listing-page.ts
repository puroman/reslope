import { DEFAULT_RETRIEVAL_BUDGETS } from "@reslope/contracts/retrieval";
import { BadRequestError } from "@/lib/errors";

export const LISTING_PAGE_DEFAULT = 50;
export const LISTING_PAGE_MAX = 200;
export const LISTING_PAGE_CHARS = DEFAULT_RETRIEVAL_BUDGETS.listChars;

export interface ListingPageParams {
  limit: number;
  cursor?: { updatedAt: number; slug: string };
}

export interface ListableRow {
  slug: string;
  updatedAt: number;
}

export function parseListingPageParams(params: URLSearchParams): ListingPageParams | null {
  const limitRaw = params.get("limit");
  const cursorRaw = params.get("cursor");
  if (limitRaw === null && cursorRaw === null) return null;
  const limit = limitRaw === null ? LISTING_PAGE_DEFAULT : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > LISTING_PAGE_MAX) {
    throw new BadRequestError(`limit must be an integer from 1 to ${LISTING_PAGE_MAX}`);
  }
  return { limit, ...(cursorRaw ? { cursor: decodeListingCursor(cursorRaw) } : {}) };
}

export function encodeListingCursor(row: ListableRow): string {
  return Buffer.from(JSON.stringify({ u: row.updatedAt, s: row.slug }), "utf8").toString("base64url");
}

export function decodeListingCursor(cursor: string): { updatedAt: number; slug: string } {
  if (!cursor || cursor.length > 2048) throw new BadRequestError("cursor is invalid");
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new BadRequestError("cursor is invalid");
  }
  const value = parsed as { u?: unknown; s?: unknown } | null;
  if (!value || !Number.isSafeInteger(value.u) || (value.u as number) < 0 || typeof value.s !== "string" || !value.s) {
    throw new BadRequestError("cursor is invalid");
  }
  return { updatedAt: value.u as number, slug: value.s };
}

export function sortNewestFirst<T extends ListableRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) =>
    b.updatedAt - a.updatedAt || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

export function listingPage<T extends ListableRow>(sorted: readonly T[], params: ListingPageParams): {
  rows: T[]; total: number; hasMore: boolean; nextCursor: string | null;
} {
  const start = params.cursor
    ? sorted.findIndex(row => row.updatedAt < params.cursor!.updatedAt
      || (row.updatedAt === params.cursor!.updatedAt && row.slug > params.cursor!.slug))
    : 0;
  const from = start < 0 ? sorted.length : start;
  const rows = sorted.slice(from, from + params.limit);
  const hasMore = from + rows.length < sorted.length;
  return {
    rows,
    total: sorted.length,
    hasMore,
    nextCursor: hasMore && rows.length ? encodeListingCursor(rows[rows.length - 1]) : null,
  };
}

export function trimToListingBudget<T>(rows: T[], assemble: (rows: T[]) => unknown): T[] {
  const kept = [...rows];
  while (kept.length > 1 && JSON.stringify(assemble(kept)).length > LISTING_PAGE_CHARS) kept.pop();
  return kept;
}

export function leanListingRow<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const lean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value) && !value.length) continue;
    if (key === "totalViews" && value === 0) continue;
    if (key === "versionCount" && value === 1) continue;
    if (key === "entry" && value === "index.html") continue;
    if (key === "mainAudience" && "access" in row && row.access) continue;
    if (key === "createdAt") continue;
    lean[key] = value;
  }
  return lean;
}
