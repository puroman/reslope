import { BadRequestError, UploadConflictError } from "@/lib/errors";

/** `arriving` marks a file that storage is about to get. Nobody can say yet whether it is there. */
export interface Receipt { relpath: string; bytes: number; sha256?: string; arriving?: true }
export interface Upload { versionId: string; files: Receipt[]; createdAt: number; ownerKey: string }

/** An exclusive claim. It ends by itself when the process holding it dies. */
export interface Claim {
  run<T>(work: () => Promise<T>): Promise<T>;
  release(): Promise<void>;
}

/** An upload as it stands. `free` means that nobody but this caller has claimed it. */
export interface Found<U extends Upload> { upload: U; published: boolean; free: boolean }

export interface UploadIo<U extends Upload> {
  limits: { readonly maxBytes: number; readonly maxFiles: number };
  find(id: string): Promise<Found<U> | null>;
  openedBefore(time: number): Promise<U[]>;
  /** The partly received files of an upload. Each is an upload of its own. */
  parts(upload: U): Promise<U[]>;
  isPublished(id: string): Promise<boolean>;
  /** Replace the receipts only if they still equal `before` and, with `open`, nobody else has claimed or published the upload. */
  swapReceipts(id: string, before: Receipt[], after: Receipt[], open?: boolean): Promise<boolean>;
  /** Null when the upload is gone or someone else has claimed it. */
  claim(id: string): Promise<Claim | null>;
  /** Forget the upload in one step if it is free. No commit can succeed afterwards. */
  forgetIfFree(id: string): Promise<boolean>;
  forget(id: string): Promise<void>;
  removeFiles(upload: U): Promise<void>;
}

export const UPLOAD_TTL_MS = 6 * 60 * 60 * 1000;
const SWAP_ATTEMPTS = 16;

/** The tree is not finished. The upload stays open so that the caller can finish it. */
export class IncompleteUploadError extends Error {
  readonly statusCode = 400;
}

const gone = () => Object.assign(new Error("The upload session does not exist or has expired; please start again"), { statusCode: 404 });
export const uploadBusy = () => Object.assign(new Error("Another change to this upload is in progress; retry shortly"), { statusCode: 409 });

/** Storage may hold a file whose replacement never arrived. Its old bytes must not be published. */
export function assertComplete(receipts: readonly Receipt[], stored: readonly string[]): void {
  const received = new Set(receipts.map(file => file.relpath));
  const pending = receipts.find(file => file.arriving)?.relpath ?? stored.find(path => !received.has(path));
  if (pending !== undefined) throw new IncompleteUploadError(`An uploaded file is incomplete: ${pending}. Retry that file before committing`);
}

export function assertProjectSize(bytes: number, maxBytes: number): void {
  if (bytes > maxBytes) throw new BadRequestError(`The project is ${Math.round(bytes / 1048576)}MB, over the limit (${Math.round(maxBytes / 1048576)}MB)`);
}

/** Only content that can never be published is worth deleting. Any other failure can be retried. */
export function refusesContent(error: unknown): boolean {
  if (error instanceof IncompleteUploadError) return false;
  const { statusCode, code, data } = error as { statusCode?: number; code?: string; data?: { code?: string } };
  return statusCode === 400 || (code ?? data?.code) === "quota_exceeded";
}

export function uploads<U extends Upload>(io: UploadIo<U>) {
  const unavailable = async (id: string) => await io.find(id) ? uploadBusy() : gone();

  async function usable(found: Found<U> | null, ownerKey?: string | null): Promise<U | null> {
    if (!found) return null;
    const { upload, published } = found;
    if (published) { await complete(upload.versionId); return null; }
    if (Date.now() - upload.createdAt > UPLOAD_TTL_MS) { await discard(upload.versionId); return null; }
    return ownerKey === undefined || upload.ownerKey === ownerKey ? upload : null;
  }

  const open = async (id: string, ownerKey?: string | null) => usable(await io.find(id), ownerKey);

  function assertRoom(upload: Pick<U, "files">, incoming: number): void {
    const { maxBytes, maxFiles } = io.limits;
    if (upload.files.reduce((sum, file) => sum + file.bytes, incoming) > maxBytes) {
      throw new BadRequestError(`The whole project exceeds the limit (${Math.round(maxBytes / 1048576)}MB)`);
    }
    if (upload.files.length >= maxFiles) throw new BadRequestError(`Too many files (limit ${maxFiles})`);
  }

  /** Files of one upload arrive in parallel, so a lost swap is normal: read again and retry. */
  async function change(upload: U, update: (receipts: Receipt[]) => Receipt[], free = false): Promise<void> {
    let current: U | null = upload;
    for (let attempt = 1; ; attempt++) {
      const before: Receipt[] = current.files;
      let after = before, refusal: unknown;
      try { after = update(before); } catch (error) { refusal = error; }
      // A refusal counts only if it was based on the current receipts.
      if (await io.swapReceipts(upload.versionId, before, after, free)) {
        if (refusal) throw refusal;
        upload.files = after;
        return;
      }
      if (attempt === SWAP_ATTEMPTS) throw new UploadConflictError();
      await new Promise(resolve => setTimeout(resolve, 5 + Math.random() * Math.min(80, attempt * 10)));
      current = await usable(free ? await findFree(upload) : await io.find(upload.versionId), upload.ownerKey);
      if (!current) throw gone();
    }
  }

  async function findFree(upload: U): Promise<Found<U>> {
    const found = await io.find(upload.versionId);
    if (!found) throw gone();
    if (!found.free) throw uploadBusy();
    return found;
  }

  /** The last check before a file lands: refused bytes must not stay in the tree without a receipt. Unless the caller holds the upload, a commit has to see from now on that the file is arriving. */
  function admit(upload: U, relpath: string, bytes: number, held: boolean): Promise<void> {
    return change(upload, receipts => {
      const files = receipts.filter(file => file.relpath !== relpath);
      assertRoom({ files }, bytes);
      return held ? receipts : [...files, { relpath, bytes, arriving: true }];
    }, true);
  }

  /** Withdraw the receipt while the bytes are replaced, so a commit cannot take the old ones. */
  async function begin(upload: U, relpath: string): Promise<void> {
    await findFree(upload);
    await change(upload, receipts => {
      const clash = receipts.find(file => file.relpath.startsWith(`${relpath}/`) || relpath.startsWith(`${file.relpath}/`));
      if (clash) throw new BadRequestError(`File/directory collision: ${relpath} and ${clash.relpath}`);
      return receipts.filter(file => file.relpath !== relpath || file.arriving);
    });
  }

  function record(upload: U, relpath: string, bytes: number, sha256?: string): Promise<void> {
    return change(upload, receipts => {
      const files = receipts.filter(file => file.relpath !== relpath);
      assertRoom({ files }, bytes);
      return [...files, { relpath, bytes, ...(sha256 ? { sha256 } : {}) }];
    });
  }

  /** Run a commit, or a change to a package, that nothing else may interrupt. */
  async function claim<T>(upload: U, work: () => Promise<T>): Promise<T> {
    const held = await io.claim(upload.versionId);
    if (!held) throw await unavailable(upload.versionId);
    try {
      const current = await open(upload.versionId);
      if (!current) throw gone();
      upload.files = current.files;
      return await held.run(work);
    } finally {
      await held.release();
    }
  }

  /** Returns false when someone else is publishing the upload. */
  async function discard(id: string): Promise<boolean> {
    const found = await io.find(id);
    if (!found) return true;
    if (!await io.forgetIfFree(id)) return false;
    const { upload } = found;
    for (const part of await io.parts(upload)) await discard(part.versionId);
    // The orphan sweep retries a failed removal.
    if (!await io.isPublished(id)) await io.removeFiles(upload).catch(() => {});
    return true;
  }

  async function complete(id: string): Promise<void> {
    const found = await io.find(id);
    if (!found) return;
    for (const part of await io.parts(found.upload)) await discard(part.versionId);
    await io.forget(id);
  }

  async function sweep(now: number = Date.now()): Promise<number> {
    const expired = await io.openedBefore(now - UPLOAD_TTL_MS);
    for (const upload of expired) await discard(upload.versionId);
    return expired.length;
  }

  return { open, assertRoom, begin, admit, record, claim, discard, complete, sweep };
}
