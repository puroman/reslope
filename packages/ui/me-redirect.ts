const ACCOUNT_TABS = new Set(["uploads", "tokens", "connections"]);
const CARRIED = ["folder", "sort", "q", "kind", "view", "intent", "sharing", "page", "lang"];

export function meRedirectTarget(params: URLSearchParams): string {
  const tab = params.get("tab") ?? "owned";
  if (ACCOUNT_TABS.has(tab)) {
    const next = new URLSearchParams({ tab });
    const lang = params.get("lang");
    if (lang) next.set("lang", lang);
    return `/account?${next}`;
  }
  const next = new URLSearchParams({ scope: tab === "collab" || tab === "recent" ? tab : "owned" });
  for (const key of CARRIED) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  return `/?${next}`;
}
