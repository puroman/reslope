import { useCallback, useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Banner, Button, Dialog } from "../design";
import { smallText } from "../design/overlay";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import { readNewArtifactPolicy } from "../sharing/new-artifact-policy";
import { refusedWith } from "../sharing/sharing-request";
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

type NewPolicy = Awaited<ReturnType<typeof readNewArtifactPolicy>>;

/** Says who can open the next upload. A new version keeps the access of its artifact.
    Without an account the server decides and does not say, so nothing is promised. */
function useReaders(guest: boolean, version?: NextVersion) {
  const { t, json, emailDomains } = useUi();
  const open = (audience: Audience) => audience === "login" && emailDomains.length ? t("People at {domains} will be able to open it.", { domains: emailDomains.join(", ") }) : t(READERS[audience]);
  const words = (next: NewPolicy) => !next ? "" : next.several && next.policy.audience === "tenant" ? t("Members of {workspace} will be able to open it.", { workspace: next.workspace.name }) : open(next.policy.audience);
  /** Undefined until the server has answered. */
  const [next, setNext] = useState<NewPolicy | "failed">();
  const asks = !guest && !version;
  const read = useCallback(() => readNewArtifactPolicy(json, answerInTime()).catch(error => refusedWith(error, 401, 403, 404) ? null : "failed" as const), [json]);
  useEffect(() => {
    if (!asks) return;
    let current = true;
    void read().then(answer => { if (current) setNext(answer); });
    return () => { current = false; };
  }, [asks, read]);
  const known = next !== undefined && next !== "failed";
  return {
    text: guest ? t(READERS.private) : version ? version.audience && (version.audience === "private" ? t("The owner and everyone it is shared with will be able to open it.") : open(version.audience)) : known && words(next),
    known: !asks || known, failed: next === "failed",
    again() { setNext(undefined); void read().then(setNext); },
    /** The setting may have changed in another tab. Reads it once more and compares it with what the person read. */
    async check(): Promise<"same" | "changed" | "failed"> {
      if (!asks) return "same";
      const now = await read();
      setNext(now);
      return now === "failed" ? now : known && words(now) === words(next) ? "same" : "changed";
    },
  };
}

/** Asks before a new page or a new version is uploaded. Closing it any other way than with the upload button gives false.
    `overtaken` says that someone else published a version since the file was chosen. */
export function UploadConfirmation({ content, version, overtaken, guest = false, onClose }: {
  content: Picked; version?: NextVersion; overtaken?: boolean; guest?: boolean; onClose: (agreed: boolean) => void;
}) {
  const { t } = useUi();
  const [open, setOpen] = useState(true);
  const agreed = useRef(false), left = useRef(false);
  const readers = useReaders(guest, version);
  const [checking, setChecking] = useState(false), [changed, setChanged] = useState(false);
  async function agree() {
    setChecking(true);
    const found = await readers.check();
    setChecking(false);
    // Closed while the server was asked: nothing is uploaded.
    if (left.current) return;
    setChanged(found === "changed");
    if (found !== "same") return;
    agreed.current = true;
    setOpen(false);
  }
  const leave = () => { left.current = true; setOpen(false); };
  const { files, folder } = content;
  const name = folder?.name ?? (files.length === 1 ? files[0].path : countText(t, files.length, "{n} file", "{n} files"));
  return <Dialog open={open} disablePointerDismissal onOpenChange={leave} onOpenChangeComplete={shown => { if (!shown) onClose(agreed.current); }}
    title={t(overtaken ? "Someone published a newer version" : version ? "Upload a new version" : folder ? "Upload this folder?" : files.length === 1 ? "Upload this file?" : "Upload these files?")}
    footer={<>
      <Button onClick={leave}>{t("Cancel")}</Button>
      <Button variant="primary" busy={checking} disabled={checking || !readers.known} onClick={() => void agree()}>{t("Upload")}</Button>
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
      readers.known && changed && t("Who can open it has changed."),
      readers.text,
    ].filter(Boolean).join(" ")}</p>
    {readers.failed && <Banner tone="danger" announce="assertive" again={readers.again}>{t("Could not check who will be able to open it.")}</Banner>}
  </Dialog>;
}
