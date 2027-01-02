import { instanceLabel } from "@/lib/agent-guide";
import { BadRequestError } from "@/lib/errors";

export class OtherServerError extends BadRequestError {
  readonly code = "other_server";
}

function onThisServer(base: string, value: string) {
  const url = URL.parse(value), home = new URL(base), mount = home.pathname.replace(/\/$/, "");
  if (!url || url.host !== home.host || !`${url.pathname}/`.startsWith(`${mount}/`)) {
    throw new OtherServerError(`This address is on ${url?.host || "another server"}, but this connection is ${instanceLabel(base)}. Nothing was read or changed. `
      + "Use the connected server for that address. If there is none, tell the user. Never use this library in its place.");
  }
  return { path: url.pathname.slice(mount.length), version: url.searchParams.get("version") || undefined };
}

/** Takes the token of a separate link or app invitation, or its address on this server. */
export function shareTarget(base: string, value: string): { token: string; version?: string } {
  const { path, version } = /^https?:/i.test(value) ? onThisServer(base, value) : { path: "/v/" + value, version: undefined };
  const token = /^\/v\/([\w-]+)\/?$/.exec(path)?.[1];
  if (!token || (version && !/^[\w-]{1,200}$/.test(version))) throw new BadRequestError("This is not a separate link. Pass its address with /v/ and the token, or the token alone.");
  return { token, version };
}

/** Takes a slug, or an artifact's address on this server. Messages never repeat the address, because it can open a shared artifact. */
export function artifactTarget(base: string, value: string): { slug: string; version?: string } {
  if (!/^https?:/i.test(value)) return { slug: value };
  const { path, version } = onThisServer(base, value);
  const slug = /^\/s\/([\w-]+)(?:\/|$)/.exec(path)?.[1];
  if (!slug || (version && !/^[\w-]{1,200}$/.test(version))) {
    throw new BadRequestError("This address does not name an artifact. Pass its slug, or its address with /s/ and the slug.");
  }
  return { slug, version };
}

/** Takes the token of a shared folder or library, or its address on this server. */
export function collectionToken(base: string, value: string): string {
  const path = /^https?:/i.test(value) ? onThisServer(base, value).path : "/c/" + value;
  const token = /^\/c\/([\w-]+)\/?$/.exec(path)?.[1];
  if (!token) throw new BadRequestError("This is not the link of a shared folder or library. It ends with /c/ and a token.");
  return token;
}
