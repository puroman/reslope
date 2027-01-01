import { useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ImagePlus, X } from "lucide-react";
import { cn } from "../cn";
import { Button, Input } from "../design";
import { smallText } from "../design/overlay";
import { composerTool, errorText, microText } from "./classes";
import { CommentImage } from "./comment-images";
import type { Composer, ComposerState } from "./core/composer";
import { IMAGE_TYPES, inOrder, MOST_IMAGES, type Upload } from "./core/images";
import { useT } from "./locale";

const refusals = { count: "A comment can have 4 images.", file: "Images can be PNG, JPEG or WebP, up to 5 MB each." };
const problems = {
  image_too_large: "This image is too large. Choose a smaller one.",
  image_invalid: "This image cannot be read. Choose another one.",
  image_limit: "Too many pictures wait in comments you have not sent. Send or discard some of them first.",
  failed: "Could not upload the image.",
};

/** The images of the text being written: the button that adds them, those that are there, and those on their way. */
export function ImageUploads({ composer, writing, endpoint, shareToken, disabled, children }: {
  composer: Composer; writing: ComposerState; endpoint: string; shareToken?: string; disabled: boolean;
  /** The other tools for the text. */
  children?: ReactNode;
}) {
  const t = useT();
  const picker = useRef<HTMLInputElement>(null), add = useRef<HTMLButtonElement>(null);
  const { text: { images }, uploads, imageRefusal, resized } = writing;
  /** The pressed button goes, so the keyboard moves on to the one that stays: at once, not after what the reader does next. */
  const take = (away: () => void) => { flushSync(away); add.current?.focus(); };
  const progress = ({ percent, problem }: Upload) => problem ? t(problems[problem]) : percent === 100 ? t("Processing image…") : t("Uploading {percent}%", { percent });
  const pending = (upload: Upload) => <div key={upload.id} className={cn("comment-upload-pending flex w-full min-w-0 flex-wrap items-center gap-1.5 rounded-lg border border-border p-2", smallText)}>
    <span className={cn("min-w-0 truncate", upload.problem ? "grow basis-[calc(100%_-_--spacing(14))]" : "flex-1")} title={upload.name}>{upload.name}</span><small className={upload.problem ? "order-1 grow text-destructive" : "text-muted-foreground"} role={upload.problem ? "alert" : "status"}>{progress(upload)}</small>
    {upload.problem ? <Button variant="ghost" size="xs" className="order-1 pointer-coarse:min-h-11" onClick={() => composer.retryUpload(upload.id)}>{t("Try again")}</Button>
      : <progress className="order-1 h-1 w-full accent-brand" max={100} value={upload.percent} aria-label={t("Image upload progress")} />}
    <Button variant="ghost" size="xs" iconOnly className="pointer-coarse:size-11" aria-label={t("Remove image")} onClick={() => take(() => composer.cancelUpload(upload.id))}><X size={14} /></Button>
  </div>;
  return <>
    {imageRefusal && <p role="alert" className={cn("comment-error basis-full px-2", errorText)}>{t(refusals[imageRefusal])}</p>}
    {images.length + uploads.length > 0 && <div className="my-2 flex min-w-0 basis-full flex-wrap gap-2 px-1 max-sm:max-h-[calc(var(--comment-viewport-height,100dvh)*.2)] max-sm:overflow-auto max-sm:pt-2">
      {inOrder(images, uploads).map(image => "percent" in image ? pending(image) : <div key={image.id} className="comment-upload-item relative pointer-coarse:grid pointer-coarse:grid-cols-[auto_44px] pointer-coarse:items-start pointer-coarse:gap-1">
        <CommentImage attachment={image} endpoint={endpoint} shareToken={shareToken} />
        {resized.includes(image.id) && <small role="status" className={cn("mt-1 block max-w-28 text-muted-foreground pointer-coarse:col-span-full pointer-coarse:row-start-2", microText)}>{t("Made smaller to fit the limit")}</small>}
        <Button variant="secondary" size="xs" iconOnly disabled={disabled} aria-label={t("Remove image")}
          className="comment-upload-remove absolute -top-2 -right-2 rounded-full dark:bg-card dark:hover:bg-accent pointer-coarse:static pointer-coarse:col-start-2 pointer-coarse:row-start-1 pointer-coarse:size-11"
          onClick={() => take(() => composer.removeImage(image))}><X size={14} /></Button>
      </div>)}
    </div>}
    <div className="flex flex-1 items-center">
      {children}
      <Input ref={picker} type="file" accept={IMAGE_TYPES.join()} multiple hidden aria-label={t("Attach images")}
        onChange={event => { composer.addImages([...event.target.files ?? []]); event.target.value = ""; }} />
      <Button variant="ghost" size="sm" iconOnly className={composerTool} ref={add} disabled={disabled || images.length + uploads.length >= MOST_IMAGES} aria-label={t("Attach images")}
        title={t("Paste or choose an image")} onClick={() => picker.current?.click()}><ImagePlus /></Button>
    </div>
  </>;
}
