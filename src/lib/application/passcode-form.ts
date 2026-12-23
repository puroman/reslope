import { errorResponse, privateJson, readBodyWithinUploadLimit } from "@/lib/api-http";
import { rateLimit } from "@/lib/config";
import { checkRateLimit, clientKey, RateLimitError } from "@/lib/ratelimit";

const FORM_BYTES = 4096;
/** Reasons the passcode page explains. */
type Failure = "empty" | "wrong" | "slow" | "unavailable";

/** Limits guesses at one link, and a sweep of many links from one address. */
export function limitGuesses(request: Request, kind: "share" | "main-passcode", id: string): void {
  checkRateLimit(request, Date.now(), `${kind}:${id}`);
  checkRateLimit(request, Date.now(), `${kind}-scan:${clientKey(request)}`, rateLimit.burst * 10);
}

/** Answers a submitted passcode: a form goes back to `page`, a script gets JSON. */
export function passcodeForm(request: Request, page: URL) {
  const scripted = (request.headers.get("content-type") ?? "").includes("application/json");
  const back = () => new Response(null, { status: 303, headers: { location: page.href, "cache-control": "private, no-store" } });
  const refuse = (error: string, status: number, failure?: Failure, code?: string) => {
    if (scripted) return privateJson({ error, code }, status);
    if (failure) page.searchParams.set("e", failure);
    return back();
  };
  return {
    scripted, refuse,
    async read(): Promise<{ passcode: string; version?: string }> {
      const body = await readBodyWithinUploadLimit(request, FORM_BYTES);
      const fields: unknown = await (scripted ? body.json() : body.formData().then(Object.fromEntries)).catch(() => null);
      const { passcode, version } = (fields ?? {}) as Record<string, unknown>;
      return { passcode: typeof passcode === "string" ? passcode.trim() : "", version: typeof version === "string" ? version : undefined };
    },
    admit(cookie: string) {
      const response = scripted ? privateJson({ ok: true, url: page.href }) : back();
      response.headers.append("set-cookie", cookie);
      return response;
    },
    failed: (error: unknown) => error instanceof RateLimitError && !scripted ? refuse(error.message, 429, "slow") : errorResponse(error),
  };
}
