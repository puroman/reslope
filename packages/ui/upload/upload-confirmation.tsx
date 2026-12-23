import { useRef, useState } from "react";
import { cn } from "../cn";
import { Button, Checkbox, Dialog } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";

export const checkLabel = "flex items-center gap-2 max-sm:min-h-11";
export type UploadChoice = { official: boolean; draft: boolean };

/** Asks before a new page is uploaded. Closing it any other way than with the upload button gives null. */
export function UploadConfirmation({ onClose }: { onClose: (choice: UploadChoice | null) => void }) {
  const { t } = useUi();
  const [open, setOpen] = useState(true);
  const [mark, setMark] = useState<"official" | "draft" | null>(null);
  const choice = useRef<UploadChoice | null>(null);
  const option = (name: "official" | "draft", label: string) => <label className={checkLabel}>
    <Checkbox checked={mark === name} onChange={event => setMark(event.currentTarget.checked ? name : null)} /> {label}
  </label>;
  return <Dialog open={open} disablePointerDismissal onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) onClose(choice.current); }}
    title={t("Confirm upload")} description={t("Upload these files and create a shareable report.")}
    footer={<>
      <Button onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      <Button variant="primary" onClick={() => { choice.current = { official: mark === "official", draft: mark === "draft" }; setOpen(false); }}>
        {t(mark === "official" ? "Upload and set as official" : mark === "draft" ? "Upload as draft" : "Upload")}
      </Button>
    </>}>
    <div className="grid sm:gap-3">
      {option("draft", t("Mark as Draft"))}
      {option("official", t("Set as official version after uploading"))}
    </div>
    <p className={cn("m-0 min-h-5 text-muted-foreground", smallText)}>{mark === "official" && t("This replaces any previous official designation. Its content is preserved.")}</p>
  </Dialog>;
}
