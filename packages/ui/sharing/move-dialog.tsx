import { Info } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { SharingPreview } from "@reslope/contracts/sharing-policy";
import { Banner, Field, Select } from "../design";
import { useUi } from "../runtime";
import { hint } from "./classes";
import ImpactPreview from "./impact-preview";
import SharingDialog from "./sharing-dialog";
import { failureText } from "./sharing-request";

/** Files artifacts in a folder. With `initialPreview` the folder is already chosen and only needs a confirmation. */
export default function MoveSharingDialog({ slugs, folders, initialFolderId, initialPreview, onClose, onSaved }: {
  slugs: string[];
  folders: { id: string; name: string }[];
  initialFolderId: string | null;
  initialPreview?: SharingPreview;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, json } = useUi();
  const [folderId, setFolderId] = useState(initialFolderId);
  const [preview, setPreview] = useState(initialPreview ?? null);
  const [error, setError] = useState("");
  const send = useCallback((confirmation?: string) =>
    json<SharingPreview>("/api/v1/me/sharing/move", { method: "POST", body: { slugs, folderId, confirmation } }), [folderId, json, slugs]);
  useEffect(() => {
    if (initialPreview) return;
    let current = true;
    send().then(next => { if (current) setPreview(next); }, failure => { if (current) setError(failureText(failure)); });
    return () => { current = false; };
  }, [initialPreview, send]);

  function choose(id: string) {
    setPreview(null);
    setError("");
    setFolderId(id || null);
  }
  async function move() {
    try { await send(preview!.confirmation); }
    catch (failure) {
      await send().then(setPreview, () => {});
      throw failure;
    }
    onSaved();
    onClose();
  }
  return <SharingDialog title={t(initialPreview ? "Move and update sharing?" : slugs.length > 1 ? "Move documents" : "Move document")}
    confirmLabel={t(preview?.items.length ? "Move and update" : "Confirm move")} disabled={!preview} onClose={onClose} onSubmit={move}>
    {initialPreview
      ? <p className="scope-object m-0">{t("Move {n} artifacts to {name}", { n: slugs.length, name: folders.find(({ id }) => id === folderId)?.name ?? t("Unfiled") })}</p>
      : <Field label={t("Move to folder")}>
        <Select value={folderId ?? ""} onChange={event => choose(event.target.value)}>
          <option value="">{t("Unfiled")}</option>
          {folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </Select>
      </Field>}
    {error && <Banner tone="danger" announce="assertive">{t(error)}</Banner>}
    {preview && <>
      <ImpactPreview preview={preview} />
      {preview.items.some(({ source }) => source === "folder") && <Banner icon={<Info size={16} />}>{t("These artifacts will follow the folder's sharing settings.")}</Banner>}
      <p className={hint}>{t("When leaving, other applicable scopes take precedence over your current defaults. Independent links remain unchanged.")}</p>
    </>}
  </SharingDialog>;
}
