import { mountPath } from "@reslope/contracts/mount-path";

/**
 * Maps real Reslope thumbnail & preview URLs to relative static files inside the studio artifact folder
 * so <img src> and <iframe src> work identically locally and inside Origin's sandboxed artifact viewer.
 */
export function mountedPath(base: string, target: string): string {
  const thumb = /^\/api\/thumbnails\/([^/?#]+)/.exec(target);
  if (thumb) return `./previews/${decodeURIComponent(thumb[1])}/thumb.svg`;

  const icon = /^\/api\/icons\/([^/?#]+)/.exec(target);
  if (icon) return `./previews/${decodeURIComponent(icon[1])}/icon.svg`;

  const preview = /^\/api\/preview\/([^/?#]+)/.exec(target);
  if (preview) {
    const slug = decodeURIComponent(preview[1]);
    const qIndex = target.indexOf("?");
    const qs = qIndex >= 0 ? target.slice(qIndex) : "?v=1";
    return `./previews/${slug}/index.html${qs}`;
  }

  return mountPath(base, target);
}

export function loginPath(returnTo: string, guest = false): string {
  const params = new URLSearchParams({ return_to: returnTo });
  if (guest) params.set("guest", "1");
  return `/api/auth/login?${params}`;
}
