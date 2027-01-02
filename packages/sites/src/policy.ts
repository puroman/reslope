// The headers of a site: what its rules may loosen, and what stays fixed whatever they say.
export const DIRECTIVES = ["default-src", "script-src", "style-src", "img-src", "font-src", "connect-src", "media-src", "frame-src", "manifest-src", "form-action"] as const;
export type Directive = typeof DIRECTIVES[number];
export type Csp = Partial<Record<Directive, string[]>>;

const HOST = /^(https|wss):\/\/(\*\.)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::\d{1,5})?(?:\/[A-Za-z0-9._~/-]*)?$/;
const passive = ["img-src", "media-src", "font-src"];
/** Why a source cannot be used in a directive, or null. */
export function refusedSource(directive: Directive, source: string, app?: string): string | null {
  if (source === "'self'" || source === "'none'") return null;
  if (source === "data:") return passive.includes(directive) ? null : `data: is not allowed in ${directive}`;
  if (source === "blob:") return ["img-src", "media-src"].includes(directive) ? null : `blob: is not allowed in ${directive}`;
  if (source === "https:") return passive.includes(directive) ? null : `name each host in ${directive}`;
  if (source === "'unsafe-inline'") return directive === "style-src" ? null : `'unsafe-inline' is not allowed in ${directive}. Move inline code to a file`;
  if (source === "'wasm-unsafe-eval'") return directive === "script-src" ? null : `'wasm-unsafe-eval' is only for script-src`;
  if (/^'sha(256|384|512)-[A-Za-z0-9+/]{43,88}={0,2}'$/.test(source)) return ["script-src", "style-src"].includes(directive) ? null : `a hash is not allowed in ${directive}`;
  const host = HOST.exec(source);
  if (!host) return `"${source}" is not an allowed source`;
  if (host[1] === "wss" && directive !== "connect-src") return "wss: is only for connect-src";
  return app && reaches(source, app) ? `"${source}" covers the address of Reslope itself` : null;
}
/** Whether a source lets a page of the site load from or send to the app. */
function reaches(source: string, app: string) {
  const host = HOST.exec(source);
  return !!host && (host[3] === app || (!!host[2] && app.endsWith("." + host[3])));
}

/** What no rule can change: no plug-ins, no workers, no other base address and no frame on another site. */
export function policyOf(csp: Csp, { app, styles = [], framed = "'self'" }: { app: string; styles?: readonly string[]; framed?: "'self'" | "'none'" }) {
  const own: Csp = { "default-src": ["'self'"], "form-action": ["'none'"], ...csp };
  const lines = Object.entries(own).map(([name, sources]) => {
    const kept = sources.filter(source => !reaches(source, app));
    return `${name} ${(kept.length ? kept : ["'none'"]).join(" ")}`;
  });
  if (styles.length) {
    const from = (own["style-src"] ?? own["default-src"]!).filter(source => source !== "'none'" && !reaches(source, app));
    const line = `style-src ${[...from, ...styles].join(" ")}`, index = lines.findIndex(text => text.startsWith("style-src "));
    if (index < 0) lines.push(line); else lines[index] = line;
  }
  return [...lines, "object-src 'none'", "base-uri 'self'", `frame-ancestors ${framed}`, "worker-src 'none'"].join("; ");
}

export const REFERRER = ["no-referrer", "no-referrer-when-downgrade", "origin", "origin-when-cross-origin", "same-origin", "strict-origin", "strict-origin-when-cross-origin", "unsafe-url"] as const;
/** A picture can hold a script. Opened as a page of its own it runs nothing and is offered as a download. */
export const SVG_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox; worker-src 'none'";
/** A name such as app.3f9a2b1c.js changes with its content, so a browser can keep the file. */
export const hashedName = (path: string) => /[.-][0-9a-f]{8,64}\.[a-z0-9]+$/.test(path);
