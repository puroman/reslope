import { useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Button, Dialog } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { readNewArtifactPolicy } from "../sharing/new-artifact-policy";
import { fmtBytes, sizeOf, type Picked } from "./core/files";
import type { NextVersion } from "./use-upload";

type Audience = SharingPolicy["audience"];
const READERS: Record<Audience, string> = {
  private: "Only you and administrators will be able to open it.",
  tenant: "Members of this workspace will be able to open it.",
  login: "Signed-in users will be able to open it.",
  anyone: "Anyone with the link will be able to open it.",
  passcode: "Anyone with the link and the passcode will be able to open it.",
  public: "Everyone will be able to find and open it.",
};

/** Says who can open the next upload. A new version keeps the access of its artifact.
    Without an account the server decides and does not say, so nothing is promised. */
function useReaders(guest: boolean, version?: NextVersion) {
  const { t, json, emailDomains } = useUi();
  const open = (audience: Audience) => audience === "login" && emailDomains.length ? t("People at {domains} will be able to open it.", { domains: emailDomains.join(", ") }) : t(READERS[audience]);
  const [next, setNext] = useState<Awaited<ReturnType<typeof readNewArtifactPolicy>>>(null);
  useEffect(() => {
    if (guest || version) return;
    let current = true;
    readNewArtifactPolicy(json).then(answer => { if (current) setNext(answer); }, () => {});
    return () => { current = false; };
  }, [json, guest, version]);
  if (version) return version.audience && (version.audience === "private" ? t("The owner and everyone it is shared with will be able to open it.") : open(version.audience));
  if (guest) return t(READERS.private);
  return next && (next.several && next.policy.audience === "tenant" ? t("Members of {workspace} will be able to open it.", { workspace: next.workspace.name }) : open(next.policy.audience));
}

/** Asks before a new page or a new version is uploaded. Closing it any other way than with the upload button gives false.
    `overtaken` says that someone else published a version since the file was chosen. */
export function UploadConfirmation({ content, version, overtaken, guest = false, onClose }: {
  content: Picked; version?: NextVersion; overtaken?: boolean; guest?: boolean; onClose: (agreed: boolean) => void;
}) {
  const { t } = useUi();
  const [open, setOpen] = useState(true);
  const agreed = useRef(false);
  const readers = useReaders(guest, version);
  const { files, folder } = content;
  const name = folder?.name ?? (files.length === 1 ? files[0].path : countText(t, files.length, "{n} file", "{n} files"));
  return <Dialog open={open} disablePointerDismissal onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) onClose(agreed.current); }}
    title={t(overtaken ? "Someone published a newer version" : version ? "Upload a new version" : folder ? "Upload this folder?" : files.length === 1 ? "Upload this file?" : "Upload these files?")}
    footer={<>
      <Button onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      <Button variant="primary" onClick={() => { agreed.current = true; setOpen(false); }}>{t("Upload")}</Button>
    </>}>
    <div className="upload-content flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
      <FileUp className="size-5 flex-none text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0 grid-cols-[minmax(0,1fr)]"><span className="font-medium wrap-anywhere">{name}</span>
        <small className={cn("text-muted-foreground", smallText)}>{fmtBytes(sizeOf(content))}</small></span>
    </div>
    <p className="m-0 min-h-5 text-pretty text-(--color-text-secondary)" role="status">{[
      version && t("It becomes version {n} of “{title}”.", { n: version.number, title: version.title }),
      version && overtaken && t("Version {n}, published since you chose this file, stays in the list.", { n: version.number - 1 }),
      version?.official && t("Version {n} stays the official one.", { n: version.official }),
      readers,
    ].filter(Boolean).join(" ")}</p>
  </Dialog>;
}
