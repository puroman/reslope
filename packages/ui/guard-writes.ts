import { CSRF_FIELD, CSRF_HEADER, CSRF_PATH, CSRF_REQUIRED } from "@reslope/contracts/csrf";

interface Names { header: string; field: string; code: string; endpoint: string; token?: string | null }

/**
 * Adds the token to every write this page sends to its own server: `fetch`, XMLHttpRequest and forms. Without a token it asks for one, and it
 * repeats a refused write once. It is also sent as source and runs before the bundle, so it can use nothing from this file.
 */
function install({ header, field, code, endpoint, token }: Names) {
  const send = window.fetch.bind(window);
  const isWrite = (method = "GET") => !/^(get|head|options)$/i.test(method);
  const isOwn = (address: string) => { try { return new URL(address, document.baseURI).origin === location.origin; } catch { return false; } };
  let asking: Promise<void> | undefined;
  const ask = () => asking ??= send(endpoint, { credentials: "same-origin", cache: "no-store" })
    .then(async answer => { if (answer.ok) token = (await answer.json() as { token: string | null }).token; })
    .catch(() => {}).finally(() => { asking = undefined; });

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined;
    const credentials = init?.credentials ?? request?.credentials;
    if (!isWrite(init?.method ?? request?.method) || credentials === "omit" || !isOwn(request?.url ?? String(input))) return send(input, init);
    if (token === undefined) await ask();
    const attempt = () => {
      const headers = new Headers(init?.headers ?? request?.headers);
      if (token) headers.set(header, token);
      return send(request?.clone() ?? input, { ...init, headers });
    };
    const answer = await attempt();
    if (answer.status !== 403 || init?.body instanceof ReadableStream) return answer;
    const refusal = await answer.clone().json().catch(() => null) as { code?: string } | null;
    if (refusal?.code !== code) return answer;
    await ask();
    return attempt();
  }) as typeof fetch;

  const writes = new WeakSet<XMLHttpRequest>();
  const { open, send: sendXhr } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: [string, string | URL]) {
    if (isWrite(args[0]) && isOwn(String(args[1]))) writes.add(this);
    else writes.delete(this);
    return open.apply(this, args as never);
  } as typeof open;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body) {
    if (!writes.has(this)) return sendXhr.call(this, body);
    const start = () => {
      if (this.readyState !== XMLHttpRequest.OPENED) return;
      if (token) this.setRequestHeader(header, token);
      // A page cannot repeat this one by itself. The next try has a fresh token.
      this.addEventListener("load", () => { if (this.status === 403) void ask(); });
      sendXhr.call(this, body);
    };
    if (token === undefined) void ask().then(start);
    else start();
  };

  const fill = (form: HTMLFormElement) => {
    if (!token || !isWrite(form.method) || !isOwn(form.action)) return;
    let input = form.querySelector<HTMLInputElement>(`input[name="${field}"]`);
    if (!input) {
      input = document.createElement("input");
      input.type = "hidden";
      input.name = field;
      form.append(input);
    }
    input.value = token;
  };
  document.addEventListener("submit", event => { if (event.target instanceof HTMLFormElement) fill(event.target); }, true);
  const { submit } = HTMLFormElement.prototype;
  HTMLFormElement.prototype.submit = function () { fill(this); submit.call(this); };
}

const names = (basePath: string, token?: string | null): Names =>
  ({ header: CSRF_HEADER, field: CSRF_FIELD, code: CSRF_REQUIRED, endpoint: basePath + CSRF_PATH, token });

/** For a page that the server did not write. It asks for the token before its first write, or with `null` only after a refused one. */
export const guardWrites = (basePath: string, token?: null) => install(names(basePath, token));

/** For the head of a page from the server. The token is in the page itself, never in a script that another origin could load. */
export const guardWritesScript = (basePath: string, token: string | null | undefined) =>
  `(${install.toString()})(${JSON.stringify(names(basePath, token)).replaceAll("<", "\\u003c")});`;
