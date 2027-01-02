/** What Sites refuses, with a code that a program can act on. `details` is sent along. */
export class SiteError extends Error {
  name = "SiteError";
  constructor(readonly statusCode: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) { super(message); }
}
export const missing = (what = "Site") => new SiteError(404, "not_found", `${what} not found`);
export const conflict = (code: string, message: string, details?: Record<string, unknown>) => new SiteError(409, code, message, details);
export const invalid = (code: string, message: string, details?: Record<string, unknown>) => new SiteError(422, code, message, details);
export const forbidden = (code: string, message: string, details?: Record<string, unknown>) => new SiteError(403, code, message, details);
