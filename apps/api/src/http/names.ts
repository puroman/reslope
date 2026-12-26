import { answersOldNames, takesOldNames, withNewNames, withOldNames } from "@reslope/contracts/api-names";

const isJson = (headers: Headers) => /^application\/json\b/i.test(headers.get("content-type") ?? "");

/** The request in the names that the handlers read, or null if it gives an old and a new name different values. */
export async function requestInOldNames(request: Request, path: string): Promise<Request | null> {
  if (!takesOldNames(path)) return request;
  const url = new URL(request.url), query = withOldNames([...url.searchParams]);
  if (!query) return null;
  url.search = new URLSearchParams(query as [string, string][]).toString();
  if (!isJson(request.headers)) return new Request(url, request);
  const text = await request.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { /* The handler says what is wrong with it. */ }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return new Request(url, { ...sent(request), body: text });
  const named = withOldNames(Object.entries(body));
  return named && new Request(url, { ...sent(request), body: JSON.stringify(Object.fromEntries(named)) });
}

function sent({ method, headers, signal }: Request): RequestInit {
  const kept = new Headers(headers);
  kept.delete("content-length");
  return { method, headers: kept, signal };
}

/** The answer with the new names beside the old ones. */
export async function answerInBothNames(answer: Response, path: string): Promise<Response> {
  if (!answer.ok || !answersOldNames(path) || !isJson(answer.headers)) return answer;
  const { status, statusText } = answer, headers = new Headers(answer.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(withNewNames(await answer.json())), { status, statusText, headers });
}
