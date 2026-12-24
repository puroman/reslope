import SiteDownload from "../reader/site-download";

import { useState } from "react";
import { ExternalLink, MoreHorizontal } from "lucide-react";
import { code, column, inlineLabel, pager, rowActions, subLine } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, Checkbox, Chip, Count, Label, Menu, MenuItem, SearchField, Segmented, SettingsPage, SettingsRows, SettingsToolbar, Table, TableSkeleton } from "../design";
import { touchLink } from "../design/control-classes";
import { useUi } from "../runtime";
import { formatBytes, formatWhen } from "./format";
import ReasonDialog from "./reason-dialog";
import { useAdminData } from "./use-admin-data";
import type { AdminSiteListItem as Row, AdminSiteState } from "@reslope/contracts/admin";
import { ActionsHeading } from "./actions-heading";

type Act = { kind: "assign" | "takeDown" | "restore" | "delete" | "undelete"; site: Row };
const PAGE = 50;

export default function AdminSitesPage({ initialAnonymous }: { initialAnonymous: boolean }) {
  const { t, locale, json, Link, request, path } = useUi();
  const [q, setQ] = useState("");
  const [state, setState] = useState<AdminSiteState>("live");
  const [anonymousOnly, setAnonymousOnly] = useState(initialAnonymous);
  const [offset, setOffset] = useState(0);
  const [act, setAct] = useState<Act | null>(null);

  const params = new URLSearchParams({ q, state, limit: String(PAGE), offset: String(offset) });
  if (anonymousOnly) params.set("anonymous", "1");
  const { data, error, reload } = useAdminData<{ sites: Row[]; total: number }>(`/api/v1/admin/artifacts?${params}`);

  const STATES: { id: AdminSiteState; label: string }[] = [
    { id: "live", label: "Live" }, { id: "taken_down", label: "Taken down" }, { id: "deleted", label: "Deleted" },
  ];

  const dialog = act && {
    assign: {
      title: t("Assign owner for “{title}”", { title: act.site.title }),
      body: t("Enter the verified email of an existing account. This gives that account full control of this unowned site and records the assignment in the audit log."),
      reasonRequired: true, confirm: t("Assign owner"), danger: false,
      run: (email: string) => json(`/api/v1/admin/artifacts/${act.site.slug}/owner`, { method: "POST", body: { email } }),
    },
    takeDown: {
      title: t("Take down “{title}”?", { title: act.site.title }),
      body: t("Visitors will see “This content has been removed by an administrator”. Share links stop working. The owner can still open it and save a copy; nothing is deleted, and you can restore it at any time."),
      reasonRequired: true, confirm: t("Take down"), danger: true,
      run: (reason: string) => json(`/api/v1/admin/artifacts/${act.site.slug}`, { method: "PATCH", body: { takenDown: true, reason } }),
    },
    restore: {
      title: t("Restore “{title}”?", { title: act.site.title }),
      body: t("The site is served again to everyone its sharing settings allow."),
      reasonRequired: false, confirm: t("Restore"), danger: false,
      run: (reason: string) => json(`/api/v1/admin/artifacts/${act.site.slug}`, { method: "PATCH", body: { takenDown: false, reason: reason || undefined } }),
    },
    delete: {
      title: t("Delete “{title}”?", { title: act.site.title }),
      body: t("The site disappears for everyone, including its owner. Its files are kept for the retention window, so it can be restored from the “Deleted” view until then."),
      reasonRequired: true, confirm: t("Delete"), danger: true,
      run: (reason: string) => json(`/api/v1/admin/artifacts/${act.site.slug}`, { method: "DELETE", body: { reason } }),
    },
    undelete: {
      title: t("Restore deleted site “{title}”?", { title: act.site.title }),
      body: t("The site comes back at its old address with every version intact."),
      reasonRequired: false, confirm: t("Restore"), danger: false,
      run: (reason: string) => json(`/api/v1/admin/artifacts/${act.site.slug}`, { method: "PATCH", body: { deleted: false, reason: reason || undefined } }),
    },
  }[act.kind];

  return (
    <SettingsPage wide title={t("Sites")}>
      <div className={cn("admin-list", column, "gap-3")}>
      <SettingsToolbar>
        <SearchField placeholder={t("Search title, address or owner e-mail")} value={q} onChange={(e) => { setOffset(0); setQ(e.target.value); }} aria-label={t("Search sites")} />
        <Segmented aria-label={t("Site state")} value={state} onValueChange={(value) => { setOffset(0); setState(value as AdminSiteState); }}
          options={STATES.map((s) => ({ value: s.id, label: t(s.label) }))} />
        <Label className={inlineLabel}><Checkbox checked={anonymousOnly} onChange={(e) => { setOffset(0); setAnonymousOnly(e.target.checked); }} /> {t("Anonymous only")}</Label>
        <Count aria-hidden={data ? undefined : true}>{data ? t("{n} sites", { n: String(data.total) }) : "\u00a0"}</Count>
      </SettingsToolbar>
      {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
      {!data && !error && <SettingsRows><TableSkeleton label={t("Sites")} columns={[t("Title"), t("Owner"), t("Kind"), t("Visibility"), t("Versions"), t("Size"), t("Updated"), ""]} /></SettingsRows>}
      {data && (
        <>
          <SettingsRows>
            <Table aria-label={t("Sites")}>
              <thead>
                <tr><th scope="col">{t("Title")}</th><th scope="col">{t("Owner")}</th><th scope="col">{t("Kind")}</th><th scope="col">{t("Visibility")}</th><th scope="col">{t("Versions")}</th><th scope="col">{t("Size")}</th><th scope="col">{t("Updated")}</th><th scope="col"><ActionsHeading /></th></tr>
              </thead>
              <tbody>
                {data.sites.map((s) => (
                  <tr key={s.id}>
                    <th scope="row" data-wrap="">
                      <span className="grid min-w-0">
                        <span>
                          {s.deletedAt ? s.title : <Link href={`/s/${s.slug}`} target="_blank" rel="noreferrer" className={cn(touchLink, "inline-flex items-center gap-1 text-inherit [&>svg]:flex-none [&>svg]:text-muted-foreground")}>{s.title}<ExternalLink size={14} aria-hidden="true" /></Link>}
                          {s.takenDownAt && <> <Chip tone="danger" title={s.takenDownReason ?? undefined}>{t("Taken down")}</Chip></>}
                          {s.deletedAt && <> <Chip tone="danger">{s.purgedAt ? t("Purged") : t("Deleted")}</Chip></>}
                        </span>
                        <code className={cn(code, subLine, "font-mono")}>/s/{s.slug}</code>
                      </span>
                    </th>
                    <td>{s.anonymous ? <Chip tone="warning">{t("Anonymous")}</Chip> : <code className={code}>{s.ownerEmail ?? s.ownerName ?? s.ownerId}</code>}</td>
                    <td>{s.kind === "single" ? t("Single file") : s.kind === "document" ? t("Document") : t("Folder")}</td>
                    <td>{t(s.visibility[0].toUpperCase() + s.visibility.slice(1))}</td>
                    <td data-numeric="">{s.versionCount}</td>
                    <td data-numeric="">{formatBytes(s.byteTotal)}</td>
                    <td>{formatWhen(s.updatedAt, locale)}</td>
                    <td>
                      {/* Take down / delete are not icons in the row: they sit behind "···", named in words, as the design draws it. */}
                      {!(s.deletedAt && s.purgedAt) && (
                        <span className={rowActions}>
                          {!s.deletedAt && <SiteDownload request={request} slug={s.slug} management menuItem={false} />}
                          <Menu align="end" trigger={<Button size="sm" variant="ghost" iconOnly aria-label={t("Actions for {name}", { name: s.title })}><MoreHorizontal aria-hidden="true" /></Button>}>
                            {s.deletedAt
                              ? <MenuItem label={t("Restore")} onClick={() => setAct({ kind: "undelete", site: s })} />
                              : (
                                <>
                                  <MenuItem label={t("Open")} icon={<ExternalLink aria-hidden="true" />} onClick={() => { window.open(path(`/s/${s.slug}`), "_blank", "noopener,noreferrer"); }} />
                                  {s.takenDownAt
                                    ? <MenuItem label={t("Restore")} onClick={() => setAct({ kind: "restore", site: s })} />
                                    : <MenuItem label={t("Take down")} tone="danger" onClick={() => setAct({ kind: "takeDown", site: s })} />}
                                  {!s.ownerId && <MenuItem label={t("Assign owner")} onClick={() => setAct({ kind: "assign", site: s })} />}
                                  <MenuItem label={t("Delete")} tone="danger" onClick={() => setAct({ kind: "delete", site: s })} />
                                </>
                              )}
                          </Menu>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {data.sites.length === 0 && <tr><td colSpan={8} data-align="start">{t("No sites match.")}</td></tr>}
              </tbody>
            </Table>
          </SettingsRows>
          {data.total > PAGE && (
            <div className={pager}>
              <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t("Previous")}</Button>
              <span>{offset + 1}–{Math.min(offset + PAGE, data.total)} / {data.total}</span>
              <Button size="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>{t("Next")}</Button>
            </div>
          )}
        </>
      )}
      </div>
      <ReasonDialog
        open={act != null}
        title={dialog?.title ?? ""}
        body={dialog?.body ?? ""}
        reasonRequired={dialog?.reasonRequired ?? false}
        inputLabel={act?.kind === "assign" ? t("Recipient email") : undefined}
        inputType={act?.kind === "assign" ? "email" : undefined}
        reasonHint={t("e.g. Phishing page reported by a user")}
        confirmLabel={dialog?.confirm ?? ""}
        danger={dialog?.danger ?? false}
        onConfirm={async (reason) => { if (!dialog) return; await dialog.run(reason); reload(); }}
        onClose={() => setAct(null)}
      />
    </SettingsPage>
  );
}
