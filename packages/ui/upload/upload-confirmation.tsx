import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { FileUp } from "lucide-react";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import { cn } from "../cn";
import { Banner, Button, Dialog } from "../design";
import { smallText } from "../design/overlay";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import { onlyHere } from "../sharing/only-here";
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

/** How long the readers are on screen before the question can be answered, if they were not there at once. The second press of a double tap is no answer. */
const TIME_TO_READ = 1000;

let allowPresses = () => {};
/** The second press of a double tap was meant for the button that is gone by then, so what stands there now does not get it. */
function dropSecondPress({ clientX, clientY, detail }: { clientX: number; clientY: number; detail: number }) {
  // A key makes a click without a place.
  if (!detail) return;
  const presses = ["pointerdown", "mousedown", "click"] as const;
  const drop = (press: MouseEvent) => {
    if (Math.hypot(press.clientX - clientX, press.clientY - clientY) > 30) return;
    press.preventDefault();
    press.stopImmediatePropagation();
  };
  for (const type of presses) window.addEventListener(type, drop, true);
  allowPresses = () => { for (const type of presses) window.removeEventListener(type, drop, true); };
  setTimeout(allowPresses, 500);
}

type NewPolicy = Awaited<ReturnType<typeof readNewArtifactPolicy>>;

/** Says who can open the next upload. A new version keeps the access that its artifact has now, which may not be the one it had when the page was opened.
    Without an account the server decides and does not say, so nothing is promised. */
function useReaders(privateStart: boolean, account: string | null | undefined, version?: NextVersion) {
  const { t, json, emailDomains } = useUi();
  const open = (audience: Audience) => audience === "login" && emailDomains.length ? t("People at {domains} will be able to open it.", { domains: emailDomains.join(", ") }) : t(READERS[audience]);
  /** Undefined until the server has answered. */
  const [next, setNext] = useState<NewPolicy | Audience | "failed">();
  const asks = !privateStart && (Boolean(version) || account !== null), slug = version?.slug;
  const read = useCallback(() => (slug ? json<{ audience: Audience }>(`/api/v1/artifacts/${encodeURIComponent(slug)}/sharing?panel=1`, { signal: answerInTime() }).then(({ audience }) => audience ?? "failed")
    : readNewArtifactPolicy(json, answerInTime())).catch(() => "failed" as const).then(setNext), [json, slug]);
  useEffect(() => { if (asks) void read(); }, [asks, read]);
  const now = typeof next === "string" && next !== "failed" ? next : undefined, known = typeof next === "string" ? undefined : next;
  return {
    text: onlyHere() ? t("Only on this computer. Nobody else can open it.") : privateStart ? t(READERS.private) : version ? now && (now === "private" ? t("The owner and everyone it is shared with will be able to open it.") : open(now))
      : known === null ? t("Your workspace decides who will be able to open it.") : known && (known.several && known.policy.audience === "tenant" ? t("Members of {workspace} will be able to open it.", { workspace: known.workspace.name }) : open(known.policy.audience)),
    /** What the server compares before it publishes. */
    access: known ? `${known.workspace.id}:${known.policy.audience}` : now,
    ready: !asks || known !== undefined || now !== undefined, failed: asks && next === "failed", read,
  };
}

/** Asks before a new page or a new version is uploaded. Closing it any other way than with the upload button gives false.
    `overtaken` says that someone else published a version since the file was chosen, `changed` that the access is no longer what the person agreed to. */
export function UploadConfirmation({ content, version, overtaken, changed, guest = false, asTemplate = false, account, finalFocus, onClose }: {
  content: Picked; version?: NextVersion; overtaken?: boolean; changed?: boolean; guest?: boolean; asTemplate?: boolean; account?: string | null; finalFocus?: RefObject<HTMLElement | null>; onClose: (agreed: boolean, access?: string) => void;
}) {
  const { t } = useUi();
  const [open, setOpen] = useState(true);
  const agreed = useRef<{ access?: string }>(null), upload = useRef<HTMLButtonElement>(null);
  const readers = useReaders(guest || asTemplate, account, version);
  const repeated = Boolean(changed || overtaken), [again, setAgain] = useState(false), [read, setRead] = useState(!repeated);
  useEffect(() => {
    if (read || !readers.ready) return;
    const timer = setTimeout(() => setRead(true), TIME_TO_READ);
    return () => clearTimeout(timer);
  }, [read, readers.ready]);
  // Another question is not what a double tap lands on: a repeated one waits by itself.
  useEffect(() => allowPresses(), []);
  const surface = () => upload.current?.closest<HTMLElement>("[role=dialog]") ?? null;
  // The keyboard waits on the dialog until there is something to agree to, and goes to the button unless the person has moved it.
  // A repeated question stays there: it has something new to read. The banner with the focus is gone once another try has worked.
  useEffect(() => { if (readers.ready && read && (again || !repeated && document.activeElement === surface())) upload.current?.focus(); }, [readers.ready, read, again, repeated]);
  const { files, folder } = content;
  const name = folder?.name ?? (files.length === 1 ? files[0].path : countText(t, files.length, "{n} file", "{n} files"));
  const text = <p className="m-0 min-h-5 text-pretty text-(--color-text-secondary)" role="status">{[
    repeated && readers.text,
    version && t("It becomes version {n} of “{title}”.", { n: version.number, title: version.title }),
    version && overtaken && t("Version {n}, published since you chose this file, stays in the list.", { n: version.number - 1 }),
    version?.official && t("The official version stays the same."),
    !repeated && readers.text,
  ].filter(Boolean).join(" ")}</p>;
  return <Dialog open={open} initialFocus={() => upload.current?.disabled || repeated ? surface() : upload.current} finalFocus={finalFocus} disablePointerDismissal onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) onClose(agreed.current !== null, agreed.current?.access); }}
    title={t(changed ? "Who can open it has changed" : overtaken ? "Someone published a newer version" : version ? "Upload a new version" : folder ? "Upload this folder?" : files.length === 1 ? "Upload this file?" : "Upload these files?")}
    footer={<>
      <Button onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      <Button variant="primary" ref={upload} disabled={!readers.ready || !read}
        // A key that is held down is still the press for what stood here before.
        onKeyDown={press => { if (press.repeat) press.preventDefault(); }} onClick={press => { dropSecondPress(press); agreed.current = { access: readers.access }; setOpen(false); }}>{t("Upload")}</Button>
    </>}>
    {/* In a small window only the top is on screen, and that has to be what is new. */}
    {repeated && text}
    <div className="upload-content flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
      <FileUp className="size-5 flex-none text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0 grid-cols-[minmax(0,1fr)]"><span className="font-medium wrap-anywhere">{name}</span>
        <small className={cn("text-muted-foreground", smallText)}>{fmtBytes(sizeOf(content))}</small></span>
    </div>
    {!repeated && text}
    {readers.failed && <Banner tone="danger" announce="assertive" again={() => { setAgain(true); setRead(false); void readers.read(); }}>{t("Could not check who will be able to open it.")}</Banner>}
  </Dialog>;
}
