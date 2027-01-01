/** A web address. One with a name before the host, such as https://reslope.app@evil.test, only means to mislead. */
export function web(address: string) {
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The artifact that a link names, if the reader can show all that the link asks for: the plain page on this very server, with a version or without.
    Anything else in it, such as a file, a comment, a place or a key, is for the browser. */
export function artifactAt(baseUrl: string, address: string) {
  const href = web(address)?.href, start = `${baseUrl}/s/`;
  const [, slug, version] = href?.startsWith(start) && /^([\w-]{1,100})(?:\?version=([\w-]{1,100}))?$/.exec(href.slice(start.length)) || [];
  return slug === undefined ? undefined : { slug, version };
}

/** A deliberate trip to the browser must not bring the person straight back to the app. */
export function stayInBrowser(address: string) {
  const url = new URL(address);
  url.searchParams.set("browser", "1");
  return url.href;
}

/** One file of the artifact that the server shows at `root`. Its path is only a name in that folder, so it leads nowhere else. */
export const fileIn = (root: string, path: string) => new URL(new URL(".", root).pathname + path.split("/").map(encodeURIComponent).join("/"), root).href;

/** Whether it leads to a preview on the server of that page. Such an address holds the key to an artifact, so it stays in here. */
export function isPreview({ hostname, pathname }: URL, page: string) {
  // With a dot at its end it is the same host.
  const [link, own] = [hostname, new URL(page).hostname].map(host => host.replace(/\.$/, ""));
  if (link !== own) return false;
  try {
    return /\/api\/+preview(\/|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return true;
  }
}
