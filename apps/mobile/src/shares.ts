import { cleanName } from "@reslope/connections/names";
import { archiveFormat } from "@reslope/contracts/package-contract";
import { uploadFileKind } from "@reslope/contracts/upload-contract";
import { requireOptionalNativeModule, uuid } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import { t } from "@/i18n";

/** A file that another app handed over, copied into the app. The other app chose its name, and nothing here looks into it. */
export interface Share { file: File; name: string; size: number }
/** Why there is none: it could not be read, is of no kind that a server takes, is too large, came with others, or does not fit on the phone. */
export type Refusal = "unreadable" | "kind" | "large" | "several" | "room";

const MB = 1024 * 1024;
/** A page or a document goes in one request, which is in memory as a whole. */
export const WHOLE_LIMIT = 50 * MB;
/** An archive goes in parts, and how large it may be depends on the server. */
export const ARCHIVE_LIMIT = 1024 * MB;
const SPARE = 100 * MB;

/** The ending for a name without one that a server knows. A gzip file can be anything. */
const endings: Record<string, string> = {
  "text/html": ".html", "application/xhtml+xml": ".html", "application/pdf": ".pdf",
  "application/msword": ".doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-powerpoint": ".ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/zip": ".zip", "application/x-zip-compressed": ".zip", "application/rar": ".rar", "application/vnd.rar": ".rar", "application/x-rar-compressed": ".rar",
  "application/x-7z-compressed": ".7z", "application/x-tar": ".tar", "application/x-gtar-compressed": ".tgz",
};
const isKnown = (name: string) => Boolean(uploadFileKind(name) ?? archiveFormat(name));

/** A plain name whose ending says what the file is, as it does on the server, or nothing if that is not known. */
export function fileName(said: string, type: string): string | undefined {
  const plain = cleanName(said.split(/[/\\]/).at(-1)!, 10_000), name = isKnown(plain) ? plain : plain + (endings[type.split(";")[0]!.trim().toLowerCase()] ?? "");
  if (!isKnown(name)) return;
  const [ending] = name.match(/(\.tar)?\.[^.]+$/i)!;
  return (cleanName(name.slice(0, -ending.length), 200 - ending.length) || t("Untitled")) + ending;
}

/** What waits to be taken in. `size` is what the other app says, if it says anything. Some say -1. */
interface Found { name: string; type: string; size?: number; discard?(): void; copy(to: File, limit: number): Promise<number> }

/** An iPhone's share sheet puts it into a folder that the app and its extension share (`patches/expo-sharing@….patch`), and opens the app. */
async function fromIphone(): Promise<Found | Refusal | undefined> {
  const { takeSharedPayloads } = apple() ?? {};
  let all: { value: string; mimeType: string }[] | undefined;
  try { all = takeSharedPayloads?.(); } catch { /* A build without the extension. */ }
  if (!all?.length) return;
  const [{ value, mimeType }] = all as [{ value: string; mimeType: string }];
  if (all.length > 1) {
    for (const item of all) if (item.value) discard(item.value);
    return "several";
  }
  // The extension could read nothing.
  if (!value) return mimeType === "large" || mimeType === "room" ? mimeType : "unreadable";
  const file = new File(value);
  return { name: decodeURIComponent(value.split("/").at(-1)!), type: mimeType, size: file.size, discard: () => discard(value), async copy(to) { file.moveSync(to); return to.size; } };
}
/** Only the file from this manifest. A later share has its own directory. */
function discard(value: string) {
  try { new File(value).delete(); } catch { /* The extension clears stale files. */ }
}
const apple = () => requireOptionalNativeModule<{ takeSharedPayloads(): { value: string; mimeType: string }[] }>("ExpoSharing");

/** `modules/shared-file` says which files another app can hand over at all. */
async function fromAndroid(): Promise<Found | Refusal | undefined> {
  const found = await android()?.take();
  if (!found || found.number < newest) return;
  newest = found.number;
  if (found.several) return "several";
  if (!found.readable) return "unreadable";
  return { name: found.name ?? "", type: found.type ?? "", size: found.size ?? undefined, copy: (to, limit) => android()!.copy(found.address!, to.uri, limit) };
}
/** The number of the last share on Android. The app of an older one can be so slow to answer that it comes after a newer one. */
let newest = 0;
const android = () => requireOptionalNativeModule<{
  cancel?(): void;
  take(): Promise<{ number: number; several: boolean; readable?: boolean; address?: string; name?: string | null; type?: string | null; size?: number | null } | null>;
  /** Ends once `to` is deleted. */
  copy(from: string, to: string, limit: number): Promise<number>;
}>("SharedFile");

const shares = new Directory(Paths.cache, "shares");
/** The share that counts. One that was dropped can still be on its way. */
let current = 0;

let received: Share | Refusal | undefined;
const listeners = new Set<() => void>();
function receive(got?: Share | Refusal) {
  received = got;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
/** Also while it waits for the first sign-in, before its page is there. */
export const hasFile = () => typeof received === "object";
/** What another app handed over, until the person is done with it. */
export const useReceived = () => useSyncExternalStore(subscribe, () => received);

/** After it was sent, when the person cancels, and at the start: the app can have ended in between. Without its file, Android's reading ends too. With `only`, a later one stays. */
export function dropShares(only?: Share | Refusal) {
  if (only && only !== received) return;
  current++;
  if (Platform.OS === "android") android()?.cancel?.();
  try { if (shares.exists) shares.delete(); } catch { /* The next time does it. */ }
  if (received) receive();
}

/** Takes in what waits, in place of the one before. Nothing comes back if nothing waits, or if it was dropped meanwhile. */
export async function takeShare(): Promise<Share | Refusal | undefined> {
  const found = await (Platform.OS === "ios" ? fromIphone() : fromAndroid());
  if (!found) return;
  // It was asked for before the sending began.
  if (sending) await new Promise<void>(done => waiting.push(done));
  dropShares();
  const mine = current;
  const got = typeof found === "string" ? found : await takeIn(found);
  if (typeof got === "string" && typeof found !== "string") found.discard?.();
  if (mine !== current) return;
  if (typeof got === "string") dropShares();
  return got;
}

async function takeIn({ name: said, type, size = 0, copy }: Found): Promise<Share | Refusal> {
  const name = fileName(said, type), room = Paths.availableDiskSpace - SPARE;
  if (!name) return "kind";
  const limit = archiveFormat(name) ? ARCHIVE_LIMIT : WHOLE_LIMIT;
  if (size > limit) return "large";
  if (size > room) return "room";
  // Under a name of ours: the other one may be one that the phone cannot write.
  const folder = new Directory(shares, uuid.v4()), file = new File(folder, "file");
  try {
    folder.create({ intermediates: true, idempotent: true });
    const copied = await copy(file, Math.min(limit, room));
    if (copied > limit) return "large";
    if (copied > room) return "room";
    // Half a file would be published as a whole one.
    return copied && (size <= 0 || copied === size) ? { file, name, size: copied } : "unreadable";
  } catch { return "unreadable"; }
}

/** How many files are being sent. The next one waits meanwhile, because it takes the place of the one before. */
let sending = 0;
const waiting: (() => void)[] = [];
const look = () => void (sending || takeShare().then(got => { if (got) receive(got); }, () => receive("unreadable")));

/** Sends a file, and nothing takes its place before that has ended. */
export async function whileSending<T>(send: () => Promise<T>) {
  sending++;
  try { return await send(); } finally {
    if (!--sending) for (const go of waiting.splice(0)) go();
    look();
  }
}

let started = false;
/** Takes in the file that opened the app, and those that come later. Android too puts the app in front only after it has the file. */
export function listenForShares() {
  if (!started) { started = true; dropShares(); }
  look();
  const { remove } = AppState.addEventListener("change", now => { if (now === "active") look(); });
  return remove;
}
