/** A web address. One with a name before the host, such as https://reslope.app@evil.test, only means to mislead. */
export function web(address: string) {
  try {
    const url = new URL(address);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
}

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
