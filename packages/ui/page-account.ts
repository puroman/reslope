import { ACCOUNT_HEADER, VISITOR } from "@reslope/contracts/features";

/** A window event: the server refused a write, because the person this page belongs to is not signed in any more. */
export const ACCOUNT_REFUSED = "reslope:account-refused";

let pageAccount: string | undefined;

/** Says whose page this is, with null for a visitor. From then on nothing is saved for anybody who signed in elsewhere meanwhile. */
export function namePageAccount(id: string | null | undefined) { pageAccount = id === null ? VISITOR : id; }

/** The header that a request to this address needs. Reading needs none: what a page shows is checked by itself. */
export const accountHeaders = (url: string, method = "GET"): Record<string, string> =>
  pageAccount && !/^(get|head)$/i.test(method) && /^[^?#]*\/api\/v1\//.test(url) ? { [ACCOUNT_HEADER]: pageAccount } : {};

export function noticeRefusal(status: number, sent: Record<string, string>) {
  if (status === 401 && ACCOUNT_HEADER in sent) window.dispatchEvent(new Event(ACCOUNT_REFUSED));
}

/** Sends a request of the page in the name of the person it belongs to. */
export async function pageFetch(url: string, init?: RequestInit): Promise<Response> {
  const named = accountHeaders(url, init?.method), headers = Object.entries(named);
  if (headers.length) {
    init = { ...init, headers: new Headers(init?.headers) };
    for (const [name, value] of headers) (init.headers as Headers).set(name, value);
  }
  const response = await fetch(url, init);
  noticeRefusal(response.status, named);
  return response;
}
