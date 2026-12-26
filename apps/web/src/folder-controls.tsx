import { useState, type ReactNode } from "react";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import DeleteFolderDialog from "@reslope/ui/sharing/delete-folder-dialog";
import { Button, Dialog, Field, Input, Menu, MenuItem, useConfirm } from "@reslope/ui/design";
import { errorClass } from "@reslope/ui/feed/classes";
import { useUi } from "@reslope/ui/runtime";
import { readLocal, writeLocal } from "@reslope/ui/local-store";
import { FOLDERS_KEY, MAX_FOLDER_NAME, deleteFolder, parseFolders, renameFolder, serializeFolders } from "@reslope/contracts/folders";

/** The "…" beside a title. */
export function PlaceMenu({ label, children }: { label: string; children: ReactNode }) {
  return <Menu trigger={<Button variant="ghost" size="sm" iconOnly aria-label={label}><Ellipsis aria-hidden="true" /></Button>}>{children}</Menu>;
}

/** What the owner can do with a folder. */
export function FolderControls({ folder, local, onSaved, onDeleted }: {
  folder: { id: string; name: string }; local: boolean; onSaved: () => void; onDeleted: () => void;
}) {
  const { json, t } = useUi();
  const { confirm } = useConfirm();
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => { setDialog(null); setError(""); };
  async function rename() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (local) {
        const next = renameFolder(parseFolders(readLocal(FOLDERS_KEY)), folder.id, name);
        if (!writeLocal(FOLDERS_KEY, serializeFolders(next))) throw new Error(t("Could not rename the folder."));
      } else await json(`/api/v1/me/folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", body: { name } });
      close();
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Could not rename the folder."));
    } finally { setBusy(false); }
  }
  async function remove() {
    if (!local) { setDialog("delete"); return; }
    if (!await confirm({ title: t("Delete the folder \"{name}\"? {detail}", { name: folder.name, detail: t("The artifacts in it stay.") }), danger: true, confirmLabel: t("Delete folder") })) return;
    const next = deleteFolder(parseFolders(readLocal(FOLDERS_KEY)), folder.id);
    if (writeLocal(FOLDERS_KEY, serializeFolders(next))) onDeleted();
  }
  return <>
    <PlaceMenu label={t("Folder actions")}>
      <MenuItem label={t("Rename")} icon={<Pencil />} onClick={() => { setName(folder.name); setDialog("rename"); }} />
      <MenuItem label={t("Delete")} icon={<Trash2 />} tone="danger" onClick={() => void remove()} />
    </PlaceMenu>
    <Dialog open={dialog === "rename"} onOpenChange={open => { if (!open && !busy) close(); }} title={t("Rename folder")}
      footer={<>
        <Button disabled={busy} onClick={close}>{t("Cancel")}</Button>
        <Button variant="primary" disabled={!name.trim() || busy} onClick={() => void rename()}>{t("Save")}</Button>
      </>}>
      <form onSubmit={event => { event.preventDefault(); void rename(); }}>
        <Field label={t("Folder name")}>
          <Input autoFocus value={name} maxLength={MAX_FOLDER_NAME} onChange={event => setName(event.currentTarget.value)} />
        </Field>
      </form>
      {error && <p className={errorClass} role="alert">{error}</p>}
    </Dialog>
    {dialog === "delete" && <DeleteFolderDialog folderId={folder.id} onClose={close} onDeleted={onDeleted} />}
  </>;
}
