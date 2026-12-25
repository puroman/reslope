export function sourceLink(href: string) {
  const [route, query] = href.split("?", 2);
  const share = route.startsWith("/v/") ? decodeURIComponent(route.substring(3)) : undefined;
  return { share, version: new URLSearchParams(query).get("version") ?? undefined };
}

export const removed = (ok: boolean, status: number) => ok || status === 404;
