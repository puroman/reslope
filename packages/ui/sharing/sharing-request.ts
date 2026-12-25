import type { ServerFeature } from "@reslope/contracts/features";
import type { PublicInstance } from "@reslope/contracts/instance";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";

type Call = { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; signal?: AbortSignal };

/** Calls a sharing endpoint without caching. A refusal is thrown with its HTTP status and code. */
export async function sharingRequest<T>(request: typeof fetch, path: string, { method = "GET", body, signal }: Call = {}): Promise<T> {
  const response = await request(path, {
    method, signal, cache: "no-store",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const answer = await response.json().catch(error => {
    // An answer that broke off is no answer. An empty one, or a refusal without JSON, is.
    if (response.ok && !(error instanceof SyntaxError)) throw error;
    return null;
  });
  if (!response.ok) throw Object.assign(new Error(answer?.error || "Request failed"), { status: response.status, code: answer?.code });
  return answer;
}

/** Whether the server compares a change with what the person saw. The desktop app also talks to older ones, which refuse the extra fields. */
export async function comparesSharing(request: typeof fetch) {
  const { features } = await sharingRequest<PublicInstance>(request, "/api/v1/instance")
    // The change was not sent yet, so this must not count as a change without an answer.
    .catch(cause => { throw Object.assign(new Error("Request failed", { cause }), { status: 503 }); });
  return features?.includes("sharing-confirmation" satisfies ServerFeature) ?? false;
}

export const failureText = (error: unknown) => error instanceof Error ? error.message : "Request failed";
export function refusedWith(error: unknown, ...statuses: number[]) {
  return statuses.includes((error as { status?: number }).status ?? 0);
}
/** True when the server did not say what became of a change, so it may have been saved. */
export function unanswered(error: unknown) {
  return [0, 502, 504].includes((error as { status?: number }).status ?? 0);
}

/** Sends the reason for a management action along with every request. */
export const withReason = (request: typeof fetch, reason: string): typeof fetch => (input, init) => {
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(managementReasonHeaders(reason))) headers.set(name, value);
  return request(input, { ...init, headers });
};
