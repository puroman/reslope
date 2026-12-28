import { useEffect, useRef, useState } from "react";
import ConfirmDialog from "../confirm-dialog";
import { useUi } from "../runtime";
import { forgetRecent } from "../feed/recent-store";
import { siteNow } from "./site-data";

/** Asks before it deletes an artifact, and once more when that has changed since the question. */
export default function SiteDeleteDialog({ slug, title, onDeleted, onClose }: {
  slug: string; title: string; onDeleted: () => void; onClose: () => void;
}) {
  const { t, request } = useUi();
  const [asked, setAsked] = useState<{ title: string; version?: string }>({ title });
  const deleting = useRef(false);
  useEffect(() => {
    void siteNow(request, slug).then(now => { if (now && !deleting.current) setAsked(now); });
  }, [request, slug]);
  return <ConfirmDialog
    title={t("Delete \"{title}\"?", { title: asked.title })}
    body={t("It leaves the library and its link stops working.")}
    confirmLabel={t("Delete")}
    danger
    onConfirm={async () => {
      deleting.current = true;
      const now = await siteNow(request, slug), published = now && asked.version && now.version !== asked.version;
      if (now && (published || now.title !== asked.title)) {
        setAsked(now);
        throw new Error(t(published ? "A new version was published meanwhile. Delete it all the same?" : "It was renamed meanwhile. Delete it all the same?"));
      }
      const res = await request(`/api/v1/artifacts/${encodeURIComponent(slug)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(t("Could not delete the artifact."));
      void forgetRecent(slug);
      onDeleted();
    }}
    onClose={onClose}
  />;
}
