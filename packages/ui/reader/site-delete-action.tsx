import { Button } from "../design";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import ConfirmDialog from "../confirm-dialog";
import { useUi } from "../runtime";
import { forgetRecent } from "../feed/recent-store";

export default function SiteDeleteAction({ slug, title, onDeleted }: {
  slug: string; title: string; onDeleted: () => void;
}) {
  const { t, request } = useUi();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="menu" className="reader-menu-action text-destructive [&>svg]:text-destructive" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Trash2 size={14} aria-hidden="true" /> {t("Delete")}
      </Button>
      {open && <ConfirmDialog
        title={t("Delete \"{title}\"?", { title })}
        body={t("This site will no longer be accessible. Its files are retained temporarily according to the server's retention policy.")}
        confirmLabel={t("Delete site")}
        danger
        onConfirm={async () => {
          const res = await request(`/api/v1/artifacts/${encodeURIComponent(slug)}`, { method: "DELETE" });
          if (!res.ok && res.status !== 404) throw new Error(t("Failed to delete"));
          void forgetRecent(slug);
          onDeleted();
        }}
        onClose={() => setOpen(false)}
      />}
    </>
  );
}
