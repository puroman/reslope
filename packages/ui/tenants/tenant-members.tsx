import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ListError, useOrganisationList } from "./use-organisation-list";
import { note, pager, subLine } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, Chip, Field, Input, SearchField, Select, SettingsRows, SettingsToolbar, Table, TableSkeleton } from "../design";
import { useUi } from "../runtime";
import { failureText } from "../sharing/sharing-request";
import TenantFormDialog from "./tenant-form-dialog";

type Member = {
  user_id: string; display_name: string | null; email: string | null; role: string;
  disabled_at: number | null; is_default: boolean | number; site_count: number | string;
};
type Change = { email: string; role: string } | { userId: string; role: string | null };

const PAGE = 25, SEARCH_ABOVE = 10;
const label = (member: Member) => member.display_name || member.email || member.user_id;
const leads = (member: Member) => member.role === "admin" && !member.disabled_at;

/* On a phone every member is a block: the name on its own line, the role and the button under it. */
const memberList = cn(
  "relative [&_:is(th,td)]:py-3 [&_th[scope=row]]:wrap-anywhere [&_th[scope=row]]:whitespace-normal",
  "max-sm:block max-sm:[&_tbody]:block max-sm:[&_thead]:sr-only",
  "max-sm:[&_tbody_tr]:grid max-sm:[&_tbody_tr]:grid-cols-[max-content_minmax(0,1fr)] max-sm:[&_tbody_tr]:gap-2 max-sm:[&_tbody_tr]:px-4 max-sm:[&_tbody_tr]:py-3 max-sm:[&_tbody_tr]:[--ds-table-inset:0px] max-sm:[&_tr+tr]:border-t max-sm:[&_tr+tr]:border-border",
  "max-sm:[&_td]:h-auto max-sm:[&_th]:h-auto max-sm:[&_:is(th,td)]:min-w-0 max-sm:[&_:is(th,td)]:border-0 max-sm:[&_:is(th,td)]:p-0 max-sm:[&_:is(th,td)]:wrap-anywhere max-sm:[&_:is(th,td)]:whitespace-normal",
  "max-sm:[&_:is(th,[colspan])]:col-span-full",
);

export default function TenantMembers({ tenantId, disabled = false }: { tenantId: string; disabled?: boolean }) {
  const { t, json } = useUi();
  const endpoint = `/api/v1/tenants/${encodeURIComponent(tenantId)}/members`;
  const { data, error, reading, saved, setSaved, refresh, afterSave } = useOrganisationList<{ members: Member[] }>(endpoint);
  const [refusal, setRefusal] = useState(""), [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(""), [role, setRole] = useState("member");
  const [search, setSearch] = useState(""), [page, setPage] = useState(0);
  const [leaving, setLeaving] = useState<Member>();

  const focus = useRef<string>("");
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (busy || leaving || !focus.current) return;
    const target = panel.current?.querySelector<HTMLElement>(focus.current);
    const fallback = panel.current?.querySelector<HTMLElement>(".ds-banner button, input[type=email]:enabled");
    (target?.matches(":enabled") ? target : fallback)?.focus();
    focus.current = "";
  }, [busy, leaving]);

  /** Throws only when the change itself is refused. A list that cannot be read again shows up in `error`. */
  async function save(change: Change) {
    setRefusal("");
    setSaved(false);
    await json(endpoint, { method: "PUT", body: change });
    if ("userId" in change) {
      focus.current = change.role ? `[data-member="${CSS.escape(change.userId)}"] select` : "input[type=email]";
    }
    await afterSave();
  }
  async function apply(change: Change) {
    setBusy(true);
    try { await save(change); return true; }
    catch (cause) { setRefusal(failureText(cause)); return false; }
    finally { setBusy(false); }
  }
  async function add(event: FormEvent) {
    event.preventDefault();
    if (await apply({ email: email.trim(), role })) setEmail("");
  }

  const members = data?.members ?? [], problem = refusal || error, locked = reading || busy || disabled || !data;
  const onlyLeader = (member: Member) => leads(member) && members.filter(leads).length === 1;
  function obstacle(member: Member) {
    if (disabled) return t("Enable this tenant before changing members.");
    if (onlyLeader(member)) return t("Assign another active administrator first.");
    if (Number(member.site_count)) return t("Transfer owned artifacts before removing this member.");
    return member.is_default ? t("Change this user's default publishing tenant first.") : "";
  }
  const found = members.filter(member => `${member.display_name ?? ""} ${member.email ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  // Removing the last member of a page leaves the page before it.
  const shown = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE) - 1)), first = shown * PAGE;
  if (data && page !== shown) setPage(shown);
  const roles = <><option value="member">{t("Tenant member")}</option><option value="admin">{t("Tenant administrator")}</option></>;
  const columns = [t("User"), t("Tenant role"), t("Actions")];

  function row(member: Member) {
    const reason = obstacle(member), alone = onlyLeader(member);
    return <tr key={member.user_id} data-member={member.user_id}>
      <th scope="row">{label(member)}{member.disabled_at && <> <Chip tone="danger">{t("Disabled")}</Chip></>}<span className={cn("tenant-sub min-w-34", subLine)}>{member.email}</span></th>
      <td>
        <Select className="w-max" aria-label={t("Role for {name}", { name: label(member) })} value={member.role} disabled={locked || Boolean(member.disabled_at) || alone}
          onChange={event => void apply({ userId: member.user_id, role: event.target.value })}>{roles}</Select>
        {alone && <span className={cn("tenant-sub", subLine)}>{t("Last active administrator")}</span>}
      </td>
      <td><Button size="sm" disabled={locked || Boolean(reason)} onClick={() => setLeaving(member)}>{t("Remove")}</Button>{reason && <span className={cn("tenant-block-reason mt-1 whitespace-normal", subLine)}>{reason}</span>}</td>
    </tr>;
  }
  return <div ref={panel} className="tenant-members grid gap-3">
    {disabled && <Banner tone="warning">{t("Enable this tenant before changing members.")}</Banner>}
    <SettingsRows>
      <form className="tenant-member-add flex flex-wrap items-center gap-2 px-4 py-3" onSubmit={add}>
        <Field className="flex-[1_1_192px]">
          <Input type="email" required aria-label={t("Existing user email")} placeholder={t("Existing user email")} value={email} disabled={locked} onChange={event => setEmail(event.target.value)} />
        </Field>
        <Select className="w-auto max-w-full" aria-label={t("Tenant role")} value={role} disabled={locked} onChange={event => setRole(event.target.value)}>{roles}</Select>
        <Button type="submit" variant="primary" disabled={locked || !email.trim()}>{t("Add member")}</Button>
      </form>
    </SettingsRows>
    {problem && <ListError error={problem} saved={saved} retry={() => { setRefusal(""); void refresh(); }} />}
    {saved && !reading && data && <Banner tone="success" announce="polite">{t("Saved")}</Banner>}
    {!data && !problem && <SettingsRows><TableSkeleton label={t("Members")} rows={3} columns={columns} /></SettingsRows>}
    {data && <>
      {(members.length > SEARCH_ABOVE || search) && <SettingsToolbar>
        <SearchField aria-label={t("Search members")} placeholder={t("Search members")} value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
      </SettingsToolbar>}
      <SettingsRows><Table className={cn("tenant-member-list", memberList)} aria-label={t("Members")}>
        <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{found.length ? found.slice(first, first + PAGE).map(row) : <tr><td colSpan={3}>{t("No members match.")}</td></tr>}</tbody>
      </Table></SettingsRows>
      {found.length > PAGE && <SettingsToolbar className={pager}>
        <Button size="sm" disabled={!shown} onClick={() => setPage(shown - 1)}>{t("Previous")}</Button>
        <span>{first + 1}–{Math.min(first + PAGE, found.length)} / {found.length}</span>
        <Button size="sm" disabled={first + PAGE >= found.length} onClick={() => setPage(shown + 1)}>{t("Next")}</Button>
      </SettingsToolbar>}
    </>}
    <p className={note}>{t("Adding members does not change their default publishing tenant.")}<br />{t("Keep at least one active administrator.")}</p>
    {leaving && <TenantFormDialog danger title={t("Remove member")} confirmLabel={t("Remove")} onSubmit={() => save({ userId: leaving.user_id, role: null })} onClose={() => setLeaving(undefined)}>
      <p>{label(leaving)}</p>
      <p>{t("This removes membership and personal artifact grants in this tenant. Rejoining will not restore those grants.")}</p>
    </TenantFormDialog>}
  </div>;
}
