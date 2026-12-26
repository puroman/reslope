import type { CommentAttachment } from "@reslope/contracts/discussions/contracts";
import { commentAttachmentSchema } from "@reslope/contracts/discussions/contracts";
import { accountHeaders, noticeRefusal } from "../page-account";
import type { Outbox } from "./core/composer";

const LONGEST = 5 * 60_000;

/** Uploads one image of a comment. A refusal rejects with the server's code. Only XMLHttpRequest reports how much was sent. */
export function uploadImage(url: string, form: FormData, shareToken: string | undefined, progress: (percent: number) => void): ReturnType<Outbox["upload"]> {
  const request = new XMLHttpRequest();
  const done = new Promise<{ image: CommentAttachment; resized: boolean }>((resolve, reject) => {
    const fail = (code?: unknown) => reject(Object.assign(new Error("Image upload failed"), { code }));
    request.open("POST", url);
    if (shareToken) request.setRequestHeader("x-artifact-share", shareToken);
    const named = accountHeaders(url, "POST");
    for (const [name, value] of Object.entries(named)) request.setRequestHeader(name, value);
    request.timeout = LONGEST;
    request.upload.onprogress = ({ lengthComputable, loaded, total }) => { if (lengthComputable) progress(Math.round(loaded / total * 100)); };
    request.onerror = request.ontimeout = request.onabort = () => fail();
    request.onload = () => {
      noticeRefusal(request.status, named);
      try {
        const answer: unknown = JSON.parse(request.responseText);
        if (request.status === 201 || request.status === 200) resolve({ image: commentAttachmentSchema.parse(answer), resized: request.getResponseHeader("x-artifact-image-resized") === "true" });
        else fail((answer as { code?: unknown } | null)?.code);
      } catch { fail(); }
    };
    request.send(form);
  });
  return { done, cancel: () => request.abort() };
}
