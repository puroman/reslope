import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { app, protocol, type Session } from "electron";
import type { Server } from "./rules";

/** The web interface that ships with the app. build.mjs copies it here. */
const folder = join(import.meta.dirname, "interface");
const scheme = "reslope-ui";
const root = scheme + "://files/";
const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png" };

/** Every file that a page may load, by its address. Nothing else is read from the disk. */
const files = new Map(readdirSync(join(folder, "assets")).filter(name => extname(name) in types)
  .map(name => [root + "assets/" + name, join(folder, "assets", name)]));
const page = readFileSync(join(folder, "index.html"), "utf8").replaceAll('"./', `"${root}`);

// The emoji picker adds a style element of its own, so styles need 'unsafe-inline'.
const policy = ["default-src 'none'", `script-src ${scheme}:`, `style-src ${scheme}: 'unsafe-inline'`, `font-src ${scheme}:`, `img-src ${scheme}: 'self' data: blob:`,
  "connect-src 'self'", "frame-src 'self'", "form-action 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'"].join("; ");

/** Has to run before the app is ready. Module scripts and fonts are read across origins, so they need CORS. */
export function registerInterface() {
  if (app.isReady()) throw new Error("Too late to register the interface");
  protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, corsEnabled: true } }]);
}

export const isShipped = (address: string) => files.has(address);

/** Answers the addresses in the list, for pages of this server only. guard.ts refuses every frame but the interface's own. */
export function serveFiles({ protocol }: Session, { origin }: Server) {
  if (protocol.isProtocolHandled(scheme)) protocol.unhandle(scheme);
  protocol.handle(scheme, ({ url }) => {
    const file = files.get(url);
    if (!file) return Response.error();
    return new Response(readFileSync(file), { headers: { "content-type": types[extname(file)], "x-content-type-options": "nosniff", "access-control-allow-origin": origin } });
  });
}

/** The page itself. It learns where the server is mounted, for example at /tools. */
export function interfacePage({ base }: Server, colors: string) {
  const path = base.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const html = page.replace('name="reslope-base-path" content=""', () => `name="reslope-base-path" content="${path}"`)
    .replace("</head>", () => `<style id="server-look">${colors}</style></head>`);
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": policy, "cache-control": "no-store" } });
}
