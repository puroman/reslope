import { useCallback, useEffect, useState } from "react";
import { Folder, TriangleAlert } from "lucide-react";
import type { ScopePreview, ScopeSettings } from "@reslope/contracts/sharing-policy";
import { Banner, Waiting } from "../design";
import { useUi } from "../runtime";
import { hint } from "./classes";
import ImpactPreview from "./impact-preview";
import SharingDialog from "./sharing-dialog";
import { failureText, refusedWith } from "./sharing-request";

const endpoint = "/api/v1/me/sharing/scopes";

/** Deletes a folder, but only as the server's preview on screen describes it. */
export default function DeleteFolderDialog({ folderId, onClose, onDeleted }: { folderId: string; onClose: () => void; onDeleted: () => void }) {
  const { t, json } = useUi();
  const [shown, show] = useState<{ name: string; preview: ScopePreview }>(), [failure, fail] = useState<unknown>(), [attempt, retry] = useState(0);
  const send = useCallback((confirmation?: string) =>
    json<ScopePreview>(endpoint, { method: "POST", body: { folderId, enabled: false, deleteFolder: true, confirmation } }), [json, folderId]);
  const load = useCallback(async () => {
    const { name } = await json<ScopeSettings>(`${endpoint}?folderId=${encodeURIComponent(folderId)}`);
    return { name, preview: await send() };
  }, [json, folderId, send]);
  useEffect(() => {
    let current = true;
    load().then(next => { if (current) show(next); }, error => { if (current) fail(error); });
    return () => { current = false; };
  }, [load, attempt]);

  async function remove() {
    try { await send(shown!.preview.confirmation); }
    catch (error) {
      if (!refusedWith(error, 409)) throw error;
      show(await load());
      throw new Error(t("Something changed in the meantime. Check again before you delete the collection."));
    }
    onDeleted();
    onClose();
  }
  return <SharingDialog danger title={t("Delete collection?")} confirmLabel={t("Delete collection")} disabled={!shown} onClose={onClose} onSubmit={remove}>
    {failure ? refusedWith(failure, 401, 403, 404) ? <Banner tone="danger" announce="assertive">{t(failureText(failure))}</Banner>
      : <Banner again={() => { fail(undefined); retry(attempt + 1); }}>{t("Could not load the collection.")}</Banner> : !shown && <Waiting rows={1} />}
    {shown && <>
      <p className="scope-object m-0 flex items-center gap-2 font-medium"><Folder aria-hidden="true" size={16} className="flex-none" /><span className="min-w-0 wrap-anywhere">{shown.name}</span></p>
      <p className={hint}>{t("The artifacts are not deleted. They stay in your library, in no collection.")}</p>
      {shown.preview.scope.enabled && <>
        <ImpactPreview preview={shown.preview} />
        <Banner icon={<TriangleAlert size={16} />} tone="warning">
          {t("The collection link stops working for good.")} {t("Others may still be able to open the artifacts.")}
        </Banner>
      </>}
    </>}
  </SharingDialog>;
}
