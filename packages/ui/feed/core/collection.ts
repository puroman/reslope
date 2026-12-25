import type { CollectionReader } from "@reslope/contracts/browser";

export function collectionPage(data: CollectionReader | null, params: URLSearchParams, t: (label: string) => string) {
  const items = data?.items ?? [];
  const folders = data?.folders ?? [];
  const available = folders.length > 0;
  const count = items.reduce((n, item) => n + Number(!item.folderId), 0);
  const tabs = [{ id: "", name: t("All sites"), count: items.length }];
  if (count) tabs.push({ id: "unfiled", name: t("No folder"), count });
  tabs.push(...folders);
  const requested = params.get("folder");
  const selected = (available && tabs.find(tab => tab.id === requested)) || tabs[0];
  const query = params.get("q") ?? "";
  const lower = query.toLowerCase();
  const shown = items.filter(item => (!selected.id || (selected.id === "unfiled" ? !item.folderId : item.folderId === selected.id))
    && item.title.toLowerCase().includes(lower));
  return { tabs, available, selected, query, shown, reset: !!requested && selected.id !== requested && data?.state === "ready" };
}

export function collectionParams(current: URLSearchParams, folder: string, q: string) {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries({ folder, q })) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}
