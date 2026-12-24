import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatDate } from "@reslope/contracts/i18n";
import { Banner, Button, SettingsItem, SettingsItemSkeleton, SettingsRows, SettingsSection } from "../design";
import { useUi } from "../runtime";

type Entry = { id: string; lastUsedAt: number | null };
type ListProps<T extends Entry> = {
  resource: "tokens" | "connections";
  label: string; empty: string; action: string; failure: string;
  count: (size: number) => string;
  describe: (row: T) => { title: string; detail: string };
  children?: (refresh: () => void) => ReactNode;
};

export default function AccessList<T extends Entry>({ resource, label, empty, count, describe, action, failure, children }: ListProps<T>) {
  const { request, t, locale } = useUi();
  const endpoint = "/api/v1/me/" + resource;
  const [entries, setEntries] = useState<T[]>();
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<string>();

  const refresh = useCallback(() => {
    request(endpoint).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? t("Failed to load"));
      return body[resource] as T[];
    }).then(setEntries, cause => setError(cause instanceof Error ? cause.message : t("Failed to load")));
  }, [request, endpoint, resource, t]);
  useEffect(() => { refresh(); }, [refresh]);

  async function remove(id: string) {
    setRemoving(id);
    setError("");
    const segment = resource === "connections" ? encodeURIComponent(id) : id;
    try {
      const response = await request(endpoint + "/" + segment, { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setError(body.error ?? failure);
      }
      refresh();
    } catch {
      setError(t("Network error. Try again later."));
    } finally {
      setRemoving(undefined);
    }
  }

  function item(row: T) {
    const { title, detail } = describe(row);
    const used = row.lastUsedAt ? t("Last used {date}", { date: formatDate(row.lastUsedAt, locale) }) : t("Never used");
    return <SettingsItem key={row.id} title={title} description={detail + " · " + used}>
      <Button disabled={removing === row.id} size="sm" onClick={() => void remove(row.id)}>{action}</Button>
    </SettingsItem>;
  }

  return <>
    {children?.(refresh)}
    {error && <Banner announce="assertive" tone="danger">{error}</Banner>}
    <SettingsSection title={entries ? count(entries.length) : label} aria-label={label}>
      {entries ? <SettingsRows>{entries.length ? entries.map(item) : <SettingsItem description={empty} />}</SettingsRows>
        : !error && <SettingsRows aria-busy="true"><SettingsItemSkeleton /><SettingsItemSkeleton /></SettingsRows>}
    </SettingsSection>
  </>;
}
