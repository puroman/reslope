import { useId, useState, type ReactNode } from "react";
import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import DeleteFolderDialog from "@reslope/ui/sharing/delete-folder-dialog";
import { Button, Dialog, Field, Input, Menu, MenuItem, useConfirm } from "@reslope/ui/design";
import { errorClass } from "@reslope/ui/feed/classes";
import { useUi } from "@reslope/ui/runtime";
import { readLocal, writeLocal } from "@reslope/ui/local-store";
import { FOLDERS_KEY, MAX_FOLDER_NAME, deleteFolder, parseFolders, renameFolder, serializeFolders, type FolderState } from "@reslope/contracts/folders";
import { MAX_TAGS_PER_SITE, normalizeTag } from "@reslope/contracts/tag-format";
import type { PinnedCollections } from "./use-pinned-collections";

/** The "…" beside a title. */
export function PlaceMenu({ label, children }: { label: string; children: ReactNode }) {
  return <Menu trigger={<Button variant="ghost" size="sm" iconOnly aria-label={label}><Ellipsis aria-hidden="true" /></Button>}>{children}</Menu>;
}

/** What the owner can do with a folder, which the page calls a collection. */
export function FolderControls({ folder, local, pins, onSaved, onDeleted }: {
  folder: { id: string; name: string; tags?: string[] }; local: boolean; pins: PinnedCollections; onSaved: () => void; onDeleted: () => void;
}) {
  const { json, t } = useUi();
  const { confirm } = useConfirm();
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [name, setName] = useState(""), [tags, setTags] = useState("");
  /** The name that Save replaces, as far as this person knows. */
  const [replaced, setReplaced] = useState("");
  const [busy, setBusy] = useState(false), form = useId();
  const [error, setError] = useState("");
  /** An older server only keeps the name. */
  const tagged = !local && folder.tags !== undefined, label = tagged ? "Name and tags" : "Rename";
  const close = () => { setDialog(null); setError(""); };
  async function rename() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (local) {
        const next = renameFolder(parseFolders(readLocal(FOLDERS_KEY)), folder.id, name);
        if (!writeLocal(FOLDERS_KEY, serializeFolders(next))) throw new Error(t("Could not rename the collection."));
      } else {
        const now = await json<FolderState>("/api/v1/me/folders").then(({ folders }) => folders.find(({ id }) => id === folder.id)?.name, () => undefined);
        if (now && now !== replaced && now !== name.trim()) {
          setReplaced(now);
          throw new Error(t("It was renamed to “{title}” meanwhile. Save again to replace that.", { title: now }));
        }
        await json(`/api/v1/me/folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", body: { name, ...(tagged && { tags: [...new Set(tags.split(/[,\s]+/).flatMap(tag => normalizeTag(tag) ?? []))].slice(0, MAX_TAGS_PER_SITE) }) } });
      }
      close();
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Could not rename the collection."));
    } finally { setBusy(false); }
  }
  async function remove() {
    if (!local) { setDialog("delete"); return; }
    if (!await confirm({ title: t("Delete the collection \"{name}\"? {detail}", { name: folder.name, detail: t("The artifacts in it stay.") }), danger: true, confirmLabel: t("Delete collection") })) return;
    const next = deleteFolder(parseFolders(readLocal(FOLDERS_KEY)), folder.id);
    if (writeLocal(FOLDERS_KEY, serializeFolders(next))) onDeleted();
  }
  return <>
    <PlaceMenu label={t("Collection actions")}>
      <MenuItem label={t(pins.has(folder.id) ? "Unpin from sidebar" : "Pin to sidebar")} icon={pins.has(folder.id) ? <PinOff /> : <Pin />} onClick={() => pins.toggle(folder.id)} />
      <MenuItem label={t(label)} icon={<Pencil />} onClick={() => { setName(folder.name); setTags((folder.tags ?? []).join(", ")); setReplaced(folder.name); setDialog("rename"); }} />
      <MenuItem label={t("Delete")} icon={<Trash2 />} tone="danger" onClick={() => void remove()} />
    </PlaceMenu>
    <Dialog open={dialog === "rename"} onOpenChange={open => { if (!open && !busy) close(); }} title={t(tagged ? label : "Rename collection")}
      footer={<>
        <Button disabled={busy} onClick={close}>{t("Cancel")}</Button>
        <Button variant="primary" type="submit" form={form} disabled={!name.trim() || busy}>{t("Save")}</Button>
      </>}>
      <form id={form} className="grid gap-4" onSubmit={event => { event.preventDefault(); void rename(); }}>
        <Field label={t("Collection name")}>
          <Input autoFocus value={name} maxLength={MAX_FOLDER_NAME} onChange={event => setName(event.currentTarget.value)} />
        </Field>
        {tagged && <Field label={t("Tags")} hint={t("Separate them with commas.")}><Input value={tags} onChange={event => setTags(event.currentTarget.value)} /></Field>}
      </form>
      {error && <p className={errorClass} role="alert">{error}</p>}
    </Dialog>
    {dialog === "delete" && <DeleteFolderDialog folderId={folder.id} onClose={close} onDeleted={onDeleted} />}
  </>;
}
