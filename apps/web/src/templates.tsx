import { useCallback, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowLeft, FileUp, LockKeyhole, Pencil, Search, Trash2 } from "lucide-react";
import { cleanName } from "@reslope/contracts/names";
import type { TemplateDetail, TemplateScope } from "@reslope/contracts/templates";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import { Banner, Button, Chip, Dialog, EmptyState, Field, Input, Pressable, SearchField, Segmented, Select, useConfirm } from "@reslope/ui/design";
import { Pager } from "@reslope/ui/feed/pager";
import { useUi } from "@reslope/ui/runtime";
import { TemplateCover } from "@reslope/ui/templates/cover";
import { copyNotice, removalNotice, retainedNotice, scopes, useTemplateRead, useTemplateWrite } from "@reslope/ui/templates/model";
import { useFeedUpload } from "@reslope/ui/upload/feed-upload";
import { Inventory, TemplateEditor, useTemplates } from "./template-editor";

const pageSize = 18;
const previewPolicy = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;

/** Opened from the sidebar, also of another page, which comes here with this mark in the address. */
export const TEMPLATES_MARK = "#templates";

export function TemplateLibrary({ close, privateUpload, isAdmin }: { isAdmin: boolean; close: () => void; privateUpload: boolean }) {
  const { t } = useUi(), upload = useFeedUpload(), api = useTemplates();
  const [query, setQuery] = useState(""), [scope, setScope] = useState<TemplateScope>(), [page, setPage] = useState(0);
  const [workspaceId, setWorkspaceId] = useState<string>();
  const [selected, select] = useState<{ id: string; workspaceId: string }>();
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<{ grantRetained?: boolean }>();
  const search = useRef<HTMLInputElement>(null);
  const q = query.trim();
  const { value, problem, refresh } = useTemplateRead(useCallback((signal: AbortSignal) =>
    api.list({ q: q || undefined, scope, limit: pageSize, offset: page * pageSize }, { signal, workspaceId }), [api, q, scope, page, workspaceId]), q ? 220 : 0);
  const write = useTemplateWrite(browserRandomId), { confirm } = useConfirm();
  async function changeBuiltins(enabled: boolean) {
    if (!await confirm({
      title: enabled ? t("Show built-in templates in every workspace?") : t("Hide built-in templates in every workspace?"),
      description: t("This changes the template library for everyone on this server. Saved templates and existing copies stay available."),
      confirmLabel: enabled ? t("Show templates") : t("Hide templates"),
    })) return;
    await write.run(enabled, (_, signal) => api.setBuiltinTemplates(enabled, { signal }), () => {
      setPage(0);
      setScope(undefined);
      refresh();
    });
  }
  function clear() { setPage(0); setQuery(""); setScope(undefined); search.current?.focus(); }
  return <Dialog open size="expanded" title={t("Start with a template")} initialFocus={interaction => interaction === "touch" ? false : search.current}
    onOpenChange={next => { if (!next) close(); }} className="h-[min(47rem,100%)] [&>div]:min-h-0 [&>div]:flex-1 [&>div]:grid-rows-[auto_minmax(0,1fr)]">
    <div className="grid gap-3">
      <div className="flex items-center gap-3 [&>.ds-search]:min-w-0 [&>.ds-search]:flex-1">
        <SearchField ref={search} aria-label={t("Find by task")} placeholder={t("Find by task")} maxLength={200}
          value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
        <Button onClick={() => setAdding(true)} aria-label={t("Add template")}><FileUp aria-hidden="true" /><span className="max-sm:hidden">{t("Add template")}</span><span className="sm:hidden">{t("Add")}</span></Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented aria-label={t("Template scope")} value={scope ?? ""} options={[{ label: t("All"), value: "" },
          ...Object.entries(scopes).filter(([key]) => key !== "builtin" || scope === "builtin" || value?.builtinTemplates !== false).map(([value, label]) => ({ label: t(label), value }))]}
          onValueChange={next => { setPage(0); setScope(next as TemplateScope || undefined); }} />
        {value?.workspaces && value.workspaces.length > 1 && <Select variant="ghost" aria-label={t("Choose workspace")}
          className="max-w-48" value={value.workspaceId} onChange={event => { setWorkspaceId(event.target.value); setPage(0); }}>
          {value.workspaces.map(each => <option key={each.workspaceId} value={each.workspaceId}>{cleanName(each.workspaceName) || each.workspaceId}</option>)}
        </Select>}
        {isAdmin && typeof value?.builtinTemplates === "boolean" &&
          <Button size="sm" variant="ghost" disabled={write.busy} onClick={() => changeBuiltins(!value.builtinTemplates)}>
            {value.builtinTemplates ? t("Hide built-in templates") : t("Show built-in templates")}
          </Button>}
        <span role="status" className="ms-auto truncate text-sm text-(--color-text-secondary) max-sm:sr-only">
          {value && (value.total === 1 ? t("1 template") : t("{count} templates", { count: value.total }))}
        </span>
      </div>
    </div>
    <div key={JSON.stringify([scope, q, page])} className="-mx-1 overflow-auto overscroll-contain px-1 py-1">
      {write.problem && <Banner>{t(write.problem)}</Banner>}
      {removed && <div className="mb-3">
        <Banner title={t("Template removed")} tone={removed.grantRetained ? "warning" : "success"} announce="polite"
          actions={<Button size="sm" variant="ghost" onClick={() => setRemoved(undefined)}>{t("Dismiss")}</Button>}>
          {removed.grantRetained && t(retainedNotice)}
        </Banner>
      </div>}
      {problem ? <Banner again={() => { setWorkspaceId(undefined); refresh(); }}>{t(problem)}</Banner> : !value ? <span role="status">{t("Finding templates…")}</span>
        : !value.templates.length ? <EmptyState icon={<Search />} title={t("No templates found")} actions={q || scope || page ? <Button onClick={clear}>{t("Show all templates")}</Button> : undefined}>
          {q ? t("Try a shorter task or a different scope.") : t("Use “Save as template” on an artifact you own to add one here.")}
        </EmptyState> : <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
            {value.templates.map(item => <Pressable key={item.id} aria-label={item.title} aria-haspopup="dialog"
              className="grid min-w-0 content-start gap-2.5 rounded-xl border border-solid border-border bg-card p-2.5 wrap-anywhere hover:border-ring hover:shadow-sm"
              onClick={() => select({ id: item.id, workspaceId: value.workspaceId })}>
              <TemplateCover item={item} />
              <span className="flex min-w-0 items-start justify-between gap-2"><bdi className="line-clamp-2 font-semibold">{item.title}</bdi><Chip>{t(scopes[item.scope])}</Chip></span>
              <span className="line-clamp-2 text-sm text-(--color-text-secondary)">{item.description}</span>
              {q && item.matches.length > 0 && <span className="line-clamp-2 text-sm font-medium text-success">{t("Matches {terms}", { terms: item.matches.join(", ") })}</span>}
            </Pressable>)}
          </div>
          {value.total > pageSize && <Pager page={page} pages={Math.ceil(value.total / pageSize)} onPage={setPage} />}
        </>}
    </div>
    {adding && <Dialog open title={t("Add a template")} onOpenChange={open => { if (!open) setAdding(false); }}
      footer={privateUpload && <Button variant="primary" disabled={upload.busy} onClick={() => { upload.browse("template"); close(); }}><FileUp aria-hidden="true" />{t("Upload a file")}</Button>}>
      <p className="m-0">{t(privateUpload ? "Upload a page, document or archive as a private artifact. Review its files before choosing who can use the template." : "This server can’t guarantee a private upload. Use an existing artifact instead.")}</p>
      <p className="m-0">{t("Already have an artifact? Choose “Save as template” in its menu. For a large archive, wait for processing to finish first.")}</p>
    </Dialog>}
    {selected && <TemplateDetails {...selected} close={() => select(undefined)} refresh={refresh} onRemoved={setRemoved} />}
  </Dialog>;
}

function TemplateDetails({ id, workspaceId, close, refresh, onRemoved }: { id: string; workspaceId: string; close: () => void; refresh: () => void; onRemoved: (result: { grantRetained?: boolean }) => void }) {
  const { t } = useUi(), api = useTemplates(), { confirm } = useConfirm(), navigate = useNavigate();
  const [title, setTitle] = useState<string>(), [editing, setEditing] = useState(false), [updated, setUpdated] = useState<TemplateDetail>();
  const { value, problem, refresh: again } = useTemplateRead(useCallback((signal: AbortSignal) => api.get(id, { signal, workspaceId }), [api, id, workspaceId]));
  const write = useTemplateWrite(browserRandomId), form = useId();
  const item = updated ?? value, name = (title ?? item?.title ?? "").trim();
  async function remove() {
    if (!item?.canManage || !await confirm({ title: t("Remove “{title}”?", { title: item.title }), description: t(removalNotice(item.scope)), confirmLabel: t("Remove"), danger: true })) return;
    await write.run("remove", (_, signal) => api.remove(id, { signal, workspaceId }), result => {
      refresh();
      close();
      onRemoved(result);
    });
  }
  function create() {
    if (!name || write.busy) return;
    void write.run({ title: name }, (requestId, signal) => api.use(id, { requestId, title: name }, { workspaceId, signal }), copy => {
      void navigate("/s/" + encodeURIComponent(copy.slug), { state: { templateCopy: true } });
    });
  }
  return <Dialog open size={item?.previewHtml ? "expanded" : "wide"} title={item?.title ?? t("Template details")} closeDisabled={write.busy}
    onOpenChange={open => { if (!open && !write.busy) close(); }} footer={<>
      {write.problem && <div className="w-full"><Banner tone="danger" announce="assertive">{t(write.problem)}</Banner></div>}
      <Button className="me-auto" variant="ghost" disabled={write.busy} onClick={close}><ArrowLeft aria-hidden="true" />{t("Back")}</Button>
      {item && <Button variant="primary" form={form} type="submit" busy={write.busy} disabled={!name || write.busy}><LockKeyhole aria-hidden="true" />{t("Create private copy")}</Button>}
    </>}>
    {problem ? <Banner again={again}>{t(problem)}</Banner> : !item ? <span role="status">{t("Loading template…")}</span> : <>
      <div className="grid min-w-0 gap-4 wrap-anywhere sm:has-[iframe]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {item.scope === "builtin" && item.previewHtml && <iframe className="box-border h-60 w-full rounded-xl border border-border sm:h-full sm:min-h-96"
          title={t("Template preview")} referrerPolicy="no-referrer" sandbox="" srcDoc={previewPolicy + item.previewHtml} />}
        <div className="grid min-w-0 content-start gap-3">
          <div className="flex flex-wrap gap-1.5"><Chip>{t(scopes[item.scope])}</Chip>
            {item.capabilities.map(capability => <Chip key={capability} className="whitespace-normal">{capability}</Chip>)}</div>
          {item.description && <span>{item.description}</span>}
          {item.instructions && <div className="grid gap-1">
            <strong>{t("How to customize")}</strong><span className="max-h-32 overflow-auto whitespace-pre-wrap text-(--color-text-secondary)">{item.instructions}</span>
          </div>}
          <Inventory item={item} />
          <span className="text-sm text-(--color-text-secondary)">{t(copyNotice)}</span>
          <form id={form} onSubmit={event => { event.preventDefault(); create(); }}>
            <Field label={t("New artifact name")}><Input required maxLength={120} value={title ?? item.title} disabled={write.busy} onChange={event => setTitle(event.target.value)} /></Field>
          </form>
          {item.canManage && <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" disabled={write.busy} onClick={() => setEditing(true)}><Pencil aria-hidden="true" />{t("Edit template")}</Button>
            <Button variant="ghost" size="sm" disabled={write.busy} className="text-destructive" onClick={() => void remove()}><Trash2 aria-hidden="true" />{t("Remove template")}</Button>
          </div>}
        </div>
      </div>
      {editing && <TemplateEditor edit={item} workspaceId={workspaceId} close={() => setEditing(false)}
        changed={saved => { setUpdated(saved); setEditing(false); refresh(); }} />}
    </>}
  </Dialog>;
}
