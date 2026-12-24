import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { code } from "../account/classes";
import { Banner, Button, Input, SettingsItem, SettingsRows, SettingsSection } from "../design";
import { useUi } from "../runtime";

type Group = { name: string; label: string };

export function TagGroupSettings() {
  const { t, json } = useUi();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    json<{ groups: Group[] }>("/api/v1/admin/tag-groups").then((r) => setGroups(r.groups)).catch((e: Error) => setError(e.message));
  }, [json]);

  async function add() {
    if (busy || !name.trim()) return;
    setBusy(true); setError("");
    try {
      const r = await json<{ groups: Group[] }>("/api/v1/admin/tag-groups", { method: "POST", body: { name, label: label || undefined } });
      setGroups(r.groups); setName(""); setLabel("");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function remove(group: string) {
    setBusy(true); setError("");
    try {
      const r = await json<{ groups: Group[] }>(`/api/v1/admin/tag-groups?name=${encodeURIComponent(group)}`, { method: "DELETE" });
      setGroups(r.groups);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void add(); } };

  return <SettingsSection aria-labelledby="tag-groups-heading" title={<span id="tag-groups-heading">{t("Tag groups")}</span>}
    description={t("Groups become filter sections in the feed. Anyone who can edit an artifact, and their agents, can add new values to a group (for example project:cloud) and free tags outside the groups. Removing a group keeps its tags as plain tags.")}>
    <SettingsRows>
      {groups?.map((group) => <SettingsItem key={group.name} title={t(group.label)} description={<code className={code}>{group.name}:…</code>}>
        <Button size="sm" variant="ghost" iconOnly disabled={busy} aria-label={t("Remove group {name}", { name: group.label })} onClick={() => void remove(group.name)}><X aria-hidden="true" /></Button>
      </SettingsItem>)}
      {groups && !groups.length && <SettingsItem description={t("No groups yet.")} />}
      <SettingsItem>
        <Input type="text" value={name} maxLength={24} placeholder={t("Name, e.g. client")} aria-label={t("Group name")} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} />
        <Input type="text" value={label} maxLength={40} placeholder={t("Label, e.g. Client")} aria-label={t("Group label")} onChange={(e) => setLabel(e.target.value)} onKeyDown={onEnter} />
        <Button disabled={busy || !name.trim()} onClick={() => void add()}>{t("Add group")}</Button>
      </SettingsItem>
    </SettingsRows>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
  </SettingsSection>;
}
