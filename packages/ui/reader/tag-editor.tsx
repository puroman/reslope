import { useId, useRef, useState } from "react";
import { Tag, X } from "lucide-react";
import { MAX_TAGS_PER_SITE, normalizeTag, orderTags, splitTag } from "@reslope/contracts/tag-format";
import { Chip, Input, NativePopover, Pressable } from "../design";
import { useUi } from "../runtime";
import { call } from "./site-data";

type Group = { name: string; label: string };
const WIDTH = 320, MARGIN = 12, GAP = 8;

/** Shows an artifact's tags and lets its editors change them. Each change is saved at once and shown before the answer. */
export function TagEditor({ slug, initialTags, groups: knownGroups, canEdit, onSaved, onError }: {
  slug: string;
  initialTags: readonly string[];
  groups: readonly Group[];
  canEdit: boolean;
  onSaved?: () => void;
  onError: (message: string) => void;
}) {
  const { t, Link, request } = useUi();
  const panelId = useId(), listId = useId();
  const panel = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const [edited, setEdited] = useState<{ over: readonly string[]; tags: readonly string[] }>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<{ groups: Group[]; tags: { tag: string }[] }>();
  // An edit stands until the page brings newer tags.
  const tags = edited?.over === initialTags ? edited.tags : initialTags;
  const groups = catalog?.groups ?? knownGroups, names = groups.map(group => group.name);
  if (!tags.length && !canEdit) return null;

  async function save(next: string[]) {
    const show = (shown: readonly string[]) => setEdited({ over: initialTags, tags: shown });
    show(next);
    setBusy(true);
    try {
      show((await call<{ tags: string[] }>(request, `/api/sites/${encodeURIComponent(slug)}/tags`, t("Could not save tags"), { method: "PUT", body: { tags: next } })).tags);
      setDraft("");
      onSaved?.();
    } catch (error) {
      show(tags);
      onError((error as Error).message);
    } finally { setBusy(false); }
  }
  function add() {
    const tag = normalizeTag(draft);
    if (busy) return;
    if (!tag || tags.includes(tag)) setDraft("");
    else if (tags.length >= MAX_TAGS_PER_SITE) onError(t("At most {count} tags per artifact", { count: MAX_TAGS_PER_SITE }));
    else void save([...tags, tag]);
  }
  function toggle() {
    const { left, bottom } = trigger.current!.getBoundingClientRect(), width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN);
    Object.assign(panel.current!.style, { width: `${width}px`, top: `${bottom + GAP}px`, left: `${Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN))}px` });
    panel.current!.togglePopover();
    if (canEdit && !catalog) void call<NonNullable<typeof catalog>>(request, "/api/tags", "").then(setCatalog, () => {}); // Suggestions are optional.
  }

  const suggestions = [...names.map(name => `${name}:`), ...(catalog?.tags ?? []).map(item => item.tag).filter(tag => !tags.includes(tag))];
  return <>
    <Pressable ref={trigger} className="vis-chip tag-trigger" aria-controls={panelId} aria-haspopup="dialog" onClick={toggle}>
      <Tag size={14} aria-hidden="true" />
      <span>{tags.length ? t("Tags {count}", { count: tags.length }) : t("Add tags")}</span>
    </Pressable>
    <NativePopover ref={panel} id={panelId} role="dialog" aria-label={t("Tags")} className="tag-panel">
      {tags.length ? <div className="tag-panel-list">{orderTags([...tags], names).map(tag => {
        const { group, value } = splitTag(tag, names);
        const label = groups.find(({ name }) => name === group)?.label;
        return <Chip key={tag} className="reader-tag">
          <Link href={`/?tag=${encodeURIComponent(tag)}`} title={t("Show artifacts tagged {tag}", { tag })}>
            {label ? <span className="tag-chip-group">{t(label)}</span> : "#"}{value}
          </Link>
          {canEdit && <Pressable className="tag-chip-remove" disabled={busy} aria-label={t("Remove tag {tag}", { tag })} onClick={() => void save(tags.filter(other => other !== tag))}>
            <X size={14} aria-hidden="true" />
          </Pressable>}
        </Chip>;
      })}</div> : <p className="tag-panel-note">{t("No tags yet.")}</p>}
      {canEdit && <form className="tag-add-form" onSubmit={event => { event.preventDefault(); add(); }}>
        <Input className="tag-add-input" disabled={busy} value={draft} list={listId} maxLength={60} aria-label={t("Add a tag")}
          placeholder={names.length ? t("{example} or a tag", { example: `${names[0]}:…` }) : t("Add a tag")} onChange={event => setDraft(event.target.value)} />
        <datalist id={listId}>{suggestions.map(tag => <option key={tag} value={tag} />)}</datalist>
        <p className="tag-panel-note">{t("Use group:value for a group ({groups}), or any word. Press Enter to add.", { groups: names.join(", ") })}</p>
      </form>}
    </NativePopover>
  </>;
}
