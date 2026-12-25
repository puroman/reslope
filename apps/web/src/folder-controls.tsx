import { useState, type ReactNode } from "react";
import { Ellipsis, Pencil, Trash2, UserPlus } from "lucide-react";
import ScopeSharingDialog from "@reslope/ui/sharing/scope-dialog";
import { Button, Dialog, Field, Input, Menu, MenuItem, useConfirm } from "@reslope/ui/design";
import { errorClass } from "@reslope/ui/feed/classes";
import { useUi } from "@reslope/ui/runtime";
import { readLocal, writeLocal } from "@reslope/ui/local-store";
import { FOLDERS_KEY, deleteFolder, parseFolders, renameFolder, serializeFolders } from "@reslope/contracts/folders";

/** The "…" beside a title. */
export function PlaceMenu({ label, children }: { label: string; children: ReactNode }) {
  return <Menu trigger={<Button variant="ghost" size="sm" iconOnly aria-label={label}><Ellipsis aria-hidden="true" /></Button>}>{children}</Menu>;
}

/** What the owner can do with a folder, or with the whole library when no folder is given. */
export function FolderControls({ folder, local, onSaved, onDeleted }: {
  folder?: { id: string; name: string }; local: boolean; onSaved: () => void; onDeleted: () => void;
}) {
  const { json, t } = useUi();
  const { confirm } = useConfirm();
  const [dialog, setDialog] = useState<"rename" | "share" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => { setDialog(null); setError(""); };
  async function rename() {
    if (!folder || !name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (local) {
        const next = renameFolder(parseFolders(readLocal(FOLDERS_KEY)), folder.id, name);
        if (!writeLocal(FOLDERS_KEY, serializeFolders(next))) throw new Error(t("Failed to load"));
      } else await json(`/api/v1/me/folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", body: { name } });
      close();
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Failed to load"));
    } finally { setBusy(false); }
  }
  async function remove() {
    if (!folder) return;
    if (!local) { setDialog("delete"); return; }
    if (!await confirm({ title: t("Delete the folder \"{name}\"? {detail}", { name: folder.name, detail: t("Sites are not affected.") }), danger: true, confirmLabel: t("Delete folder") })) return;
    const next = deleteFolder(parseFolders(readLocal(FOLDERS_KEY)), folder.id);
    if (writeLocal(FOLDERS_KEY, serializeFolders(next))) onDeleted();
  }
  return <>
    <PlaceMenu label={t(folder ? "Folder actions" : "Library actions")}>
      {folder && <MenuItem label={t("Rename")} icon={<Pencil />} onClick={() => { setName(folder.name); setDialog("rename"); }} />}
      {/* Sharing a place has no command yet, so it stays here. */}
      {!local && <MenuItem label={t(folder ? "Share folder" : "Share all sites")} icon={<UserPlus />} onClick={() => setDialog("share")} />}
      {folder && <MenuItem label={t("Delete")} icon={<Trash2 />} tone="danger" onClick={() => void remove()} />}
    </PlaceMenu>
    <Dialog open={dialog === "rename"} onOpenChange={open => { if (!open && !busy) close(); }} title={t("Rename folder")}
      footer={<>
        <Button disabled={busy} onClick={close}>{t("Cancel")}</Button>
        <Button variant="primary" disabled={!name.trim() || busy} onClick={() => void rename()}>{t("Save")}</Button>
      </>}>
      <form onSubmit={event => { event.preventDefault(); void rename(); }}>
        <Field label={t("Folder name")}>
          <Input autoFocus value={name} maxLength={40} onChange={event => setName(event.currentTarget.value)} />
        </Field>
      </form>
      {error && <p className={errorClass} role="alert">{error}</p>}
    </Dialog>
    {(dialog === "share" || dialog === "delete") && <ScopeSharingDialog folderId={folder?.id ?? null} deleting={dialog === "delete"} onClose={close}
      onSaved={dialog === "delete" ? onDeleted : onSaved} />}
  </>;
}
