import { pageFetch } from "../page-account";

export function commentHeaders(shareToken?: string): Headers {
  const headers = new Headers({ "content-type": "application/json" });
  if (shareToken) headers.set("x-artifact-share", shareToken);
  return headers;
}

/** A refused request. The server's own wording stays out of the message, because it may name private details. */
export class CommentRequestError extends Error {
  constructor(readonly status: number, readonly reason?: "image_unavailable") {
    super(`Comment request failed (${status})`);
  }
}

const SAVED_CHANGE = /^(.*\/comments)(?:\/(?!attachments(?:\/|$)|unread(?:\/|$))[^/]+\/(?:status|result|messages(?:\/[^/]+(?:\/reactions)?)?))?$/;
/** The discussion endpoint a request changes, or null for reads, draft images and read receipts. */
export function commentMutationEndpoint(url: string, method = "GET"): string | null {
  if (/^(get|head)$/i.test(method)) return null;
  return SAVED_CHANGE.exec(url.replace(/\?.*$/, ""))?.[1] ?? null;
}

/** Sends one request of the discussion screens and tells the rest of the page when a change starts and ends. */
export async function commentRequest<T>(url: string, shareToken?: string, init?: RequestInit): Promise<T> {
  const endpoint = commentMutationEndpoint(url, init?.method);
  const announce = (phase: "start" | "end") => {
    if (endpoint && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("reslope:comment-mutation", { detail: { endpoint, phase } }));
  };
  announce("start");
  try {
    const response = await pageFetch(url, { ...init, headers: commentHeaders(shareToken), cache: "no-store" });
    if (response.ok) return await response.json() as T;
    const { code } = await response.json().catch(() => null) ?? {};
    throw new CommentRequestError(response.status, code === "image_unavailable" ? code : undefined);
  } finally { announce("end"); }
}
