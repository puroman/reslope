/** Runs inside the sandbox as well as on the host. Keep storage's path rules self-contained here. */
export function canonicalPreviewPath(input: string, packagePaths = false): string | null {
  const parts = input.normalize("NFC").split(/[\\/]/);
  if (parts[0] === "." && parts.length > 1) parts.shift();
  if (packagePaths && /^[a-z]:/i.test(parts[0])) return null;
  const utf8 = new TextEncoder();
  let length = parts.length - 1; // separators
  for (const part of parts) {
    if (!part || part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part)) return null;
    if (!packagePaths && /^(?:\.git|node_modules)$/i.test(part)) return null;
    const bytes = utf8.encode(part).length;
    length += bytes;
    if (bytes > 255 || length > 1024) return null;
  }
  return parts.join("/");
}
