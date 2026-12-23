/** The URL parser resolves literal and percent-encoded dot segments. Reject
 * separators and further decoding that could change routing downstream. */
function parse(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\\\u0000-\u001f]/.test(value)) return;
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.username || url.password || /%(?:2f|5c|25|00)/i.test(url.pathname)) return;
  return url;
}

function loopback(host: string) {
  return host === "localhost" || host === "[::1]" || /^127(?:\.\d+){3}$/.test(host);
}

export function server(value: string, allowInsecureHttp = false) {
  const url = parse(value.trim());
  if (!url || /[?#]/.test(value)) throw new Error("Invalid server URL");
  const insecure = url.protocol === "http:" && !loopback(url.hostname);
  if (insecure && allowInsecureHttp !== true) throw new Error("Invalid server URL");
  return { baseUrl: url.href.replace(/\/+$/, ""), origin: url.origin, allowInsecureHttp: insecure };
}

export function matches(baseUrl: string, requestUrl: string) {
  const url = parse(requestUrl);
  const base = new URL(baseUrl);
  return url && url.origin === base.origin && (base.pathname === "/" ||
    url.pathname === base.pathname || url.pathname.startsWith(base.pathname + "/"));
}
