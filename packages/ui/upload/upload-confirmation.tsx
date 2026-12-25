import { useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import type { ScopeSettings, SharingPolicy } from "@reslope/contracts/sharing-policy";
import { fmtBytes } from "@reslope/contracts/editor/edit-base";
import { countText } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Button, Dialog } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { sizeOf, type Picked } from "./core/files";

type Audience = SharingPolicy["audience"];
const READERS: Record<Audience, string> = {
  private: "Only you and workspace administrators will be able to open it.",
  tenant: "Members of this workspace will be able to open it.",
  login: "Signed-in users will be able to open it.",
  anyone: "Anyone with the link will be able to open it.",
  passcode: "Anyone with the link and the passcode will be able to open it.",
  public: "Everyone will be able to find and open it.",
};

/** Who can open the next upload: a shared library decides first, then the person's own default.
    Without an account the server decides and does not say, so nothing is promised. */
function useNextAudience(guest: boolean) {
  const { json } = useUi();
  const [audience, setAudience] = useState<Audience | undefined>(guest ? "private" : undefined);
  useEffect(() => {
    if (guest) return;
    let current = true;
    const preferences = "/api/v1/me/sharing/preferences";
    async function read(): Promise<Audience> {
      const [library, { defaultTenant }] = await Promise.all([
        json<ScopeSettings>("/api/v1/me/sharing/scopes"), json<{ defaultTenant: { id: string } }>(preferences)]);
      if (library.enabled) return library.policy.audience;
      return (await json<{ policy: SharingPolicy }>(`${preferences}?tenantId=${encodeURIComponent(defaultTenant.id)}`)).policy.audience;
    }
    read().then(next => { if (current) setAudience(next); }, () => {});
    return () => { current = false; };
  }, [json, guest]);
  return audience;
}

/** Asks before a new page is uploaded. Closing it any other way than with the upload button gives false. */
export function UploadConfirmation({ content, guest = false, onClose }: { content: Picked; guest?: boolean; onClose: (agreed: boolean) => void }) {
  const { t } = useUi();
  const [open, setOpen] = useState(true);
  const agreed = useRef(false);
  const audience = useNextAudience(guest);
  const { files, folder } = content;
  const name = folder?.name ?? (files.length === 1 ? files[0].path : countText(t, files.length, "{n} file", "{n} files"));
  return <Dialog open={open} disablePointerDismissal onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) onClose(agreed.current); }}
    title={t(folder ? "Upload this folder?" : files.length === 1 ? "Upload this file?" : "Upload these files?")}
    footer={<>
      <Button onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      <Button variant="primary" onClick={() => { agreed.current = true; setOpen(false); }}>{t("Upload")}</Button>
    </>}>
    <div className="upload-content flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
      <FileUp className="size-5 flex-none text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0"><span className="font-medium wrap-anywhere">{name}</span>
        <small className={cn("text-muted-foreground", smallText)}>{fmtBytes(sizeOf(content))}</small></span>
    </div>
    <p className="m-0 min-h-5 text-pretty text-(--color-text-secondary)" role="status">{audience && t(READERS[audience])}</p>
  </Dialog>;
}
