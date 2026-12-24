const unsafeMountEscape = /%(?:2f|5c|25|00)/i;

function parse(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\\\u0000-\u001f]/.test(value)) return;
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.username || url.password) return;
  return url;
}

/** This computer. A name counts only if it ends in `.localhost`: `localhost.example.test` belongs to somebody else. */
function loopback(host: string) {
  return /^(?:.*[^.]\.)?localhost$/.test(host) || host === "[::1]" || /^127(?:\.\d+){3}$/.test(host);
}

export function server(value: string, allowInsecureHttp = false) {
  const url = parse(value.trim());
  if (!url || /[?#]/.test(value) || unsafeMountEscape.test(url.pathname)) throw new Error("Invalid server URL");
  const insecure = url.protocol === "http:" && !loopback(url.hostname);
  if (insecure && allowInsecureHttp !== true) throw new Error("Invalid server URL");
  return { baseUrl: url.href.replace(/\/+$/, ""), origin: url.origin, allowInsecureHttp: insecure };
}

export function matches(baseUrl: string, requestUrl: string) {
  const url = parse(requestUrl);
  const base = new URL(baseUrl);
  if (!url || url.origin !== base.origin) return false;
  if (base.pathname !== "/" && url.pathname !== base.pathname && !url.pathname.startsWith(base.pathname + "/")) return false;
  // Check the mount before decoding. A slash in a parameter can expose a
  // dot segment, but must never supply the mount boundary itself.
  let path: string;
  try { path = decodeURIComponent(url.pathname); } catch { return false; }
  return !/[\\\0]/.test(path) && !/(^|\/)\.{1,2}(\/|$)/.test(path) && !/%(?:2e|2f|5c|25|00)/i.test(path);
}
