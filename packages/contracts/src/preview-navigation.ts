// The viewer embeds each function by itself in the sandbox.
export function platformDestination(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || /[\\\x00-\x20]/.test(value)) return null;
  const match = /^([^?#]+)(?:\?([^#]*))?(?:#(.*))?$/.exec(value);
  if (!match) return null;
  const [, path, search, fragment] = match;
  if (["/", "/me", "/account", "/explore"].includes(path)) return path;
  const section = /^\/([csv])\/[\w-]{1,128}$/.exec(path)?.[1];
  if (!section) return null;

  const id = /^[\w-]{1,128}$/;
  const fields: Record<string, RegExp> = section === "c" ? { folder: id, q: /^[^\x00-\x1f\x7f]{1,512}$/ } : {
    version: id, ...(section === "s" && { collection: id }), presentation: /^1$/, thread: id, message: id, comments: /^(1|all)$/,
  };
  const input = new URLSearchParams(search), output = new URLSearchParams();
  for (const [key, allowed] of Object.entries(fields)) {
    const first = input.get(key);
    if (first && allowed.test(first)) output.set(key, first);
  }
  const comment = section !== "c" && new URLSearchParams(fragment).get("comment");
  return path + (output.size ? "?" + output : "") + (comment && id.test(comment) ? "#comment=" + comment : "");
}

export function externalDestination(value: unknown, platformOrigin?: string): string | null {
  if (typeof value !== "string" || value.length > 2048 || /[\\\x00-\x20]/.test(value)) return null;
  let address: URL;
  try { address = new URL(value); } catch { return null; }
  if (address.origin === platformOrigin || address.username || address.password) return null;
  return ["http:", "https:"].includes(address.protocol) ? address.href : null;
}
