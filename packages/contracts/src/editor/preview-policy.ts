const SAFE_CSP_SOURCE = /^(?:'[a-z-]+'|[A-Za-z0-9:/.\-*_?+%]+)$/;

// HTML's own whitespace. `\s` would add characters, such as a non-breaking space, that open the body.
const SPACE = String.raw`\t\n\f\r `;
const ATTRIBUTES = String.raw`(?:[${SPACE}]+[^${SPACE}"'<>/=]+(?:[${SPACE}]*=[${SPACE}]*(?:"[^"]*"|'[^']*'|[^${SPACE}"'=<>${"`"}]+))?)*[${SPACE}]*>`;
const BEFORE_CONTENT = new RegExp(String.raw`[${SPACE}]+|<!--(?:-?>|[^]*?(?:--!?>|$))|<[!?][^>]*>|<html${ATTRIBUTES}`, "iy");
const HEAD_TAG = new RegExp(`<head${ATTRIBUTES}`, "iy");

/**
 * The earliest point where injected markup is part of the page and still runs before everything the
 * page brings. A `<head>` counts only where a browser would honour it, so one inside a template,
 * a comment or a script cannot move the injection to a place where it stays inert.
 */
export function pageStart(html: string): { at: number; inHead: boolean } {
  // A browser drops one byte order mark, but only as the very first character.
  let at = html.startsWith("\uFEFF") ? 1 : 0;
  for (BEFORE_CONTENT.lastIndex = at; BEFORE_CONTENT.test(html); at = BEFORE_CONTENT.lastIndex);
  HEAD_TAG.lastIndex = at;
  const inHead = HEAD_TAG.test(html);
  return { at: inHead ? HEAD_TAG.lastIndex : at, inHead };
}

export function insertAtPageStart(html: string, fragment: string): string {
  const { at } = pageStart(html);
  return html.slice(0, at) + fragment + html.slice(at);
}

export function withPreviewRuntime(html: string, bootstrap?: string): string {
  return bootstrap ? insertAtPageStart(html, bootstrap) : html;
}

/**
 * Limits where an editor preview may connect. A srcdoc page inherits no policy from a response
 * header, so the rule has to be in the page. It names only connect-src: a default-src would block
 * the editor's own script. An allowlist with no usable entry blocks everything.
 */
export function withConnectSrcMeta(html: string, connectSrc: readonly string[]): string {
  const requested = connectSrc.map(value => value.trim()).filter(Boolean);
  if (!requested.length) return html;
  const safe = requested.filter(value => SAFE_CSP_SOURCE.test(value)).join(" ") || "'none'";
  return insertAtPageStart(html, `<meta http-equiv="Content-Security-Policy" content="connect-src ${safe}">`);
}
