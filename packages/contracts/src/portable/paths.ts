export type MountedPath = (path: string) => string;

function within(base: string, path: string, boundaries: string) {
  if (!base || base === "/" || !path.startsWith(base)) return false;
  return path === base || boundaries.includes(path[base.length]);
}

export function mountPath(base: string, path: string) {
  if (!base || base === "/" || path[0] !== "/" || path[1] === "/" || within(base, path, "/?#")) return path;
  return base + path;
}

// A fragment alone stays attached to the mounted page when reading a local URL.
export const localPath = (base: string, path: string) => within(base, path, "/?") ? path.substring(base.length) || "/" : path;
