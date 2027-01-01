import { instanceLabel } from "@/lib/agent-guide";
import { BadRequestError } from "@/lib/errors";

export class OtherServerError extends BadRequestError {
  readonly code = "other_server";
}

/** Takes a slug, or an artifact's address on this server. Messages never repeat the address, because it can open a shared artifact. */
export function artifactTarget(base: string, value: string): { slug: string; version?: string } {
  if (!/^https?:/i.test(value)) return { slug: value };
  const url = URL.parse(value), home = new URL(base), mount = home.pathname.replace(/\/$/, "");
  if (!url || url.host !== home.host || !`${url.pathname}/`.startsWith(`${mount}/`)) {
    throw new OtherServerError(`This address is on ${url?.host || "another server"}, but this connection is ${instanceLabel(base)}. Nothing was read or changed. `
      + "Use the connected server for that address. If there is none, tell the user. Never use this library in its place.");
  }
  const slug = /^\/s\/([\w-]+)(?:\/|$)/.exec(url.pathname.slice(mount.length))?.[1];
  const version = url.searchParams.get("version") || undefined;
  if (!slug || (version && !/^[\w-]{1,200}$/.test(version))) {
    throw new BadRequestError("This address does not name an artifact. Pass its slug, or its address with /s/ and the slug.");
  }
  return { slug, version };
}
