import { useState } from "react";
import { Banner, Button, ChoiceGroup, ChoiceItem, Field, Input, Select } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { fieldset, hint, small } from "./classes";
import { usePages } from "./use-pages";

export type Resource = { type: "site" | "tenant"; id: string };
export type Subject = { type: "user" | "tenant" | "everyone"; id?: string };
export type Binding = { id: string; subject: Subject; subjectName: string | null; roleId: string; revision: number; canEdit: boolean };
export type Change = { method: "POST"; subject: Subject; roleId: string } | { method: "PATCH"; roleId: string } | { method: "DELETE" };
type Candidate = { id: string; name?: string; display_name?: string; email?: string };

const ROLES: Record<string, [label: string, description: string]> = {
  viewer: ["Viewer", "Read current and official versions. No source download or history."],
  commenter: ["Commenter", "Read current and official versions and comment when comments are enabled."],
  editor: ["Editor", "Edit content, read history and download source files."],
  "site-admin": ["Site administrator", "Manage content, sharing and ordinary grants. Cannot transfer ownership or appoint administrators."],
  "tenant-admin": ["Workspace administrator", "Manage workspace members and administer its sites with a recorded reason."],
};
export const roleLabel = (id: string) => ROLES[id]?.[0] ?? id;
export const resourceQuery = ({ type, id }: Resource) => new URLSearchParams({ resourceType: type, resourceId: id }).toString();

/** Gives a role on a resource to someone, or changes the grant in `binding`. */
export default function AuthorizationForm({ resource, binding, request, busy, error, onChange, onClose }: {
  resource: Resource;
  binding: Binding | null;
  request: typeof fetch;
  busy: boolean;
  error: string;
  onChange: (change: Change) => void;
  onClose: () => void;
}) {
  const { t } = useUi(), query = resourceQuery(resource);
  const [type, setType] = useState(binding?.subject.type ?? "user");
  const [memberId, setMemberId] = useState("");
  const [term, setTerm] = useState("");
  const [roleId, setRoleId] = useState(binding?.roleId ?? "");
  const roles = usePages<{ id: string }>(request, `/api/v1/authorization/roles?${query}&subjectType=${type}`, "roles");
  const subjects = usePages<Candidate>(request, binding || type === "everyone" ? null
    : `/api/v1/authorization/subjects?${query}&type=${type}&q=${encodeURIComponent(term)}`, "subjects");
  const subject: Subject = type === "everyone" ? { type } : { type, id: type === "user" ? memberId : subjects.rows?.[0]?.id };
  const ready = roles.rows?.some(({ id }) => id === roleId) && (binding || type === "everyone" || (subjects.rows && subject.id));
  const failure = error || roles.error || subjects.error;

  function changeType(next: Subject["type"]) {
    setType(next);
    setMemberId("");
    setRoleId("");
  }
  return <form className="grid min-w-0 gap-3" onSubmit={event => {
    event.preventDefault();
    onChange(binding ? { method: "PATCH", roleId } : { method: "POST", subject, roleId });
  }}>
    {failure && <Banner tone="danger" announce="assertive">{failure}</Banner>}
    <Field label={t("Who receives access?")}>
      <Select disabled={Boolean(binding) || busy} value={type} onChange={event => changeType(event.target.value as Subject["type"])}>
        <option value="user">{t("Individual member")}</option>
        {resource.type === "site" && <>
          <option value="tenant">{t("All members of this workspace")}</option>
          <option value="everyone">{t("Everyone (including other workspaces)")}</option>
        </>}
      </Select>
    </Field>
    {type === "user" && !binding && <>
      <Field label={t("Find workspace member")}>
        <Input value={term} disabled={busy} placeholder={t("Name or email")} onChange={event => { setMemberId(""); setTerm(event.target.value); }} />
      </Field>
      <fieldset className={cn("authorization-candidates max-h-50 overflow-y-auto", fieldset)} disabled={busy || !subjects.rows}>
        <legend className={cn(small, "mb-1.5 p-0 font-medium")}>{t("Member")}</legend>
        {!subjects.rows ? !subjects.error && <Banner announce="polite">{t("Loading…")}</Banner>
          : subjects.rows.length === 0 ? <p className={cn(hint, "text-muted-foreground")}>{t("No matching members")}</p>
            : <ChoiceGroup aria-label={t("Member")} name="authorization-member" value={memberId} onValueChange={setMemberId}>
              {subjects.rows.map(({ id, name, display_name, email }) => <ChoiceItem key={id} value={id}
                title={display_name || name || email || id} description={display_name || name ? email : undefined} />)}
            </ChoiceGroup>}
      </fieldset>
      {subjects.more && <div><Button size="sm" disabled={busy || subjects.loading} onClick={subjects.more}>{t("Load more")}</Button></div>}
    </>}
    {binding && <p className="m-0">{binding.subjectName || binding.subject.id || t("Everyone")}</p>}
    <Field label={t("Role")} hint={roleId ? t(ROLES[roleId]?.[1] ?? roleId) : undefined}>
      <Select className="authorization-role" required disabled={busy} value={roleId} onChange={event => setRoleId(event.target.value)}>
        <option value="">{t("Select a role")}</option>
        {roles.rows?.map(({ id }) => <option key={id} value={id}>{t(roleLabel(id))}</option>)}
      </Select>
    </Field>
    {type === "everyone" && <Banner tone="warning">{t("This includes people outside your workspace. Commenting and editing require sign-in. Anonymous visitors can only read.")}</Banner>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
      {binding && <Button variant="danger" disabled={busy} onClick={() => onChange({ method: "DELETE" })}>{t("Revoke authorization")}</Button>}
      <Button type="submit" variant="primary" disabled={busy || !ready}>{t(busy ? "Saving…" : "Save authorization")}</Button>
    </div>
  </form>;
}
