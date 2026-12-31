import { Info } from "lucide-react";
import { useState } from "react";
import type { FolderState } from "@reslope/contracts/folders";
import type { SharingPreview } from "@reslope/contracts/sharing-policy";
import { Banner } from "../design";
import { useUi } from "../runtime";
import { hint } from "./classes";
import ImpactPreview from "./impact-preview";
import SharingDialog from "./sharing-dialog";

/** Asks before a move that changes who can open the artifacts. `folder` is null when they leave theirs. */
export default function MoveSharingDialog({ slugs, folder: chosen, initialPreview, onClose, onSaved }: {
  slugs: string[];
  folder: { id: string; name: string } | null;
  initialPreview: SharingPreview;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, json } = useUi();
  const [preview, setPreview] = useState(initialPreview), [folder, setFolder] = useState(chosen);
  const send = (confirmation?: string) =>
    json<SharingPreview>("/api/v1/me/sharing/move", { method: "POST", body: { slugs, folderId: folder?.id ?? null, confirmation } });
  async function move() {
    try { await send(preview.confirmation); }
    catch (failure) {
      await Promise.all([send().then(setPreview),
        folder && json<FolderState>("/api/v1/me/folders").then(({ folders }) => setFolder(folders.find(({ id }) => id === folder.id) ?? folder))]).catch(() => {});
      throw failure;
    }
    onSaved();
    onClose();
  }
  return <SharingDialog title={t("Move and change who has access?")} confirmLabel={t(preview.items.length ? "Move and update" : "Confirm move")} onClose={onClose} onSubmit={move}>
    <p className="scope-object m-0">{folder ? t("Move to {name}", { name: folder.name }) : t("Move out of the collection")}</p>
    <ImpactPreview preview={preview} />
    {preview.items.some(({ source }) => source === "folder") && <Banner icon={<Info size={16} />}>{t("They will be shared like the collection.")}</Banner>}
    <p className={hint}>{t("Outside the collection, wider sharing rules count before your own defaults. Separate links stay as they are.")}</p>
  </SharingDialog>;
}
