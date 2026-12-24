import { useMemo, useState } from "react";
import { Banner, Button, Chip, Dialog, SettingsItem, SettingsRows, SettingsSection, Table, TableSkeleton } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { small } from "./classes";
import AuthorizationForm, { resourceQuery, roleLabel, type Binding, type Change, type Resource, type Subject } from "./authorization-form";
import { failureText, sharingRequest, withReason } from "./sharing-request";
import { usePages } from "./use-pages";

const BINDINGS = "/api/v1/authorization/bindings";
const SUBJECTS: Record<Subject["type"], string> = {
  user: "Individual member", tenant: "All members of this workspace", everyone: "Anonymous visitors can only read",
};

/** The roles given directly on a site or workspace. */
export default function AuthorizationPanel({ resource, reason }: { resource: Resource; reason: string }) {
  const { t, request } = useUi(), managedRequest = useMemo(() => withReason(request, reason), [reason, request]);
  const { rows: bindings, error: listError, loading, more, reload } = usePages<Binding>(managedRequest, `${BINDINGS}?${resourceQuery(resource)}`, "bindings");
  const [editing, setEditing] = useState<Binding | null>(null), [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");

  function edit(binding: Binding | null) {
    setEditing(binding);
    setError("");
    setNotice("");
    setOpen(true);
  }
  async function save({ method, ...change }: Change) {
    setBusy(true);
    setError("");
    try {
      await sharingRequest(managedRequest, editing ? `${BINDINGS}/${encodeURIComponent(editing.id)}` : BINDINGS,
        { method, body: editing ? { ...change, expectedRevision: editing.revision } : { ...change, resource } });
      await reload();
      setNotice(t(method === "DELETE" ? "Authorization revoked" : "Authorization saved"));
      setOpen(false);
    } catch (failure) {
      setError(failureText(failure));
      void reload(); // A refusal often means that someone else changed the grant.
    } finally {
      setBusy(false);
    }
  }
  const columns = [t("Who receives access?"), t("Role")];
  return <section className="authorization-panel grid min-w-0 gap-4">
    <div className="authorization-list">
      <SettingsSection heading="h3" title={t("Authorization")} description={t("Permissions from multiple grants add together. Visibility, ownership and share links are managed separately.")}
        action={<span className="authorization-heading"><Button size="sm" onClick={() => edit(null)}>{t("Add authorization")}</Button></span>}>
        {notice && <Banner tone="success" announce="polite">{notice}</Banner>}
        {listError && <Banner tone="danger" announce="assertive">{listError}</Banner>}
        {!bindings ? <SettingsRows><TableSkeleton label={t("Authorization")} rows={3} columns={[...columns, ""]} /></SettingsRows>
          : bindings.length === 0 ? <div className="authorization-empty">
            <SettingsRows><SettingsItem description={t("No direct grants. Owners and administrators retain their existing authority.")} /></SettingsRows>
          </div>
            : <SettingsRows><Table aria-label={t("Authorization")}>
              <thead><tr>{columns.map(name => <th key={name} scope="col">{name}</th>)}<th scope="col"><span className="sr-only">{t("Actions")}</span></th></tr></thead>
              <tbody>{bindings.map(binding => <tr key={binding.id}>
                <th scope="row" data-wrap>
                  {binding.subject.type === "everyone" ? t("Everyone (including other workspaces)") : binding.subjectName || binding.subject.id}
                  <span className={cn(small, "block font-normal text-muted-foreground")}>{t(SUBJECTS[binding.subject.type])}</span>
                </th>
                <td><Chip>{t(roleLabel(binding.roleId))}</Chip></td>
                <td><Button size="sm" disabled={!binding.canEdit} onClick={() => edit(binding)}>{t("Edit")}</Button></td>
              </tr>)}</tbody>
            </Table></SettingsRows>}
        {more && <div><Button size="sm" disabled={busy || loading} onClick={more}>{t("Load more")}</Button></div>}
      </SettingsSection>
    </div>
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) setOpen(false); }} disablePointerDismissal title={t(editing ? "Edit authorization" : "Add authorization")}>
      <AuthorizationForm key={editing?.id ?? "new"} resource={resource} binding={editing} request={managedRequest} busy={busy} error={error}
        onChange={change => void save(change)} onClose={() => setOpen(false)} />
    </Dialog>
  </section>;
}
