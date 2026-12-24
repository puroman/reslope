import { useState } from "react";
import { Banner, Button, Input, Select, SettingsControls, SettingsPage, SettingsRow, SettingsRows } from "../design";
import { useUi } from "../runtime";
import type { Resource } from "./authorization-form";
import AuthorizationPanel from "./authorization-panel";
import { usePages } from "./use-pages";

type Found = { id: string; name: string; slug?: string };

/** Lets an administrator pick a site or workspace and manage its roles for a recorded reason. */
export default function AuthorizationConsole() {
  const { t, request } = useUi();
  const [type, setType] = useState<Resource["type"]>("site");
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState<Found | null>(null);
  const [draft, setDraft] = useState(""), [reason, setReason] = useState("");
  const { rows, error, loading, more } = usePages<Found>(request, `/api/v1/authorization/resources?type=${type}&q=${encodeURIComponent(term)}`, "resources");
  const found = rows ?? [], listed = !selected || found.some(({ id }) => id === selected.id) ? found : [selected, ...found];
  return <SettingsPage title={t("Authorization")} description={t("Choose a site or workspace, then assign roles to its members or a wider audience.")}>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
    <SettingsRows>
      <SettingsRow label={t("Resource type")}>
        <Select className="authorization-type" value={type} onChange={event => { setType(event.target.value as Resource["type"]); setSelected(null); }}>
          <option value="site">{t("Site")}</option>
          <option value="tenant">{t("Workspace")}</option>
        </Select>
      </SettingsRow>
      <SettingsRow label={t("Find resource")}>
        <Input className="authorization-find" value={term} onChange={event => setTerm(event.target.value)} placeholder={t("Search by name")} />
      </SettingsRow>
      <SettingsRow label={t("Resource")}>
        <SettingsControls>
          <Select className="authorization-resource" value={selected?.id ?? ""} onChange={event => setSelected(listed.find(({ id }) => id === event.target.value) ?? null)}>
            <option value="">{t("Select a resource")}</option>
            {listed.map(({ id, name, slug }) => <option key={id} value={id}>{slug ? `${name} · ${slug}` : name}</option>)}
          </Select>
          {more && <Button size="sm" disabled={loading} onClick={more}>{t("Load more")}</Button>}
        </SettingsControls>
      </SettingsRow>
    </SettingsRows>
    <form className="authorization-reason grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); setReason(draft.trim()); }}>
      <SettingsRows>
        <SettingsRow label={t("Management reason")}>
          <Input required maxLength={500} value={draft} onChange={event => setDraft(event.target.value)} placeholder={t("Why are you changing access?")} />
        </SettingsRow>
      </SettingsRows>
      <div className="flex flex-wrap justify-end gap-2"><Button type="submit" variant="primary" disabled={!selected || !draft.trim()}>{t("Manage authorization")}</Button></div>
    </form>
    {selected && reason && <AuthorizationPanel key={`${type}:${selected.id}:${reason}`} resource={{ type, id: selected.id }} reason={reason} />}
  </SettingsPage>;
}
