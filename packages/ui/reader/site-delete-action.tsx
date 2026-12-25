import ConfirmDialog from "../confirm-dialog";
import { useUi } from "../runtime";
import { forgetRecent } from "../feed/recent-store";

/** Asks before it deletes an artifact. */
export default function SiteDeleteDialog({ slug, title, onDeleted, onClose }: {
  slug: string; title: string; onDeleted: () => void; onClose: () => void;
}) {
  const { t, request } = useUi();
  return <ConfirmDialog
    title={t("Delete \"{title}\"?", { title })}
    body={t("It leaves the library and its link stops working.")}
    confirmLabel={t("Delete")}
    danger
    onConfirm={async () => {
      const res = await request(`/api/v1/artifacts/${encodeURIComponent(slug)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(t("Could not delete the artifact."));
      void forgetRecent(slug);
      onDeleted();
    }}
    onClose={onClose}
  />;
}
