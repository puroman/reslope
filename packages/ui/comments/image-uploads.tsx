import { useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ImagePlus, X } from "lucide-react";
import { Input, Pressable } from "../design";
import { CommentImage } from "./comment-images";
import type { Composer, ComposerState } from "./core/composer";
import { IMAGE_TYPES, MOST_IMAGES, type Upload } from "./core/images";
import { useT } from "./locale";

const refusals = { count: "Attach up to 4 images.", file: "Use PNG, JPEG or WebP images up to 5 MB." };
const problems = {
  image_too_large: "Image is too large. Choose a smaller image.",
  image_invalid: "Image could not be decoded. Choose another PNG, JPEG or WebP.",
  failed: "Upload failed",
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
  return <>
    {imageRefusal && <p role="alert" className="comment-error">{t(refusals[imageRefusal])}</p>}
    {images.length + uploads.length > 0 && <div className="comment-upload-list">
      {images.map(image => <div key={image.id} className="comment-upload-item">
        <CommentImage attachment={image} endpoint={endpoint} shareToken={shareToken} />
        {resized.includes(image.id) && <small role="status">{t("Resized to fit the image limit")}</small>}
        <Pressable className="comment-upload-remove" disabled={disabled} aria-label={t("Remove image")}
          onClick={() => take(() => composer.removeImage(image))}><X size={14} /></Pressable>
      </div>)}
      {uploads.map(upload => <div key={upload.id} className="comment-upload-pending">
        <span title={upload.name}>{upload.name}</span><small role={upload.problem ? "alert" : "status"}>{progress(upload)}</small>
        {upload.problem ? <Pressable onClick={() => composer.retryUpload(upload.id)}>{t("Retry")}</Pressable>
          : <progress max={100} value={upload.percent} aria-label={t("Image upload progress")} />}
        <Pressable aria-label={t("Remove image")} onClick={() => take(() => composer.cancelUpload(upload.id))}><X size={14} /></Pressable>
      </div>)}
    </div>}
    <div className="comment-image-tools">
      {children}
      <Input ref={picker} type="file" accept={IMAGE_TYPES.join()} multiple hidden aria-label={t("Attach images")}
        onChange={event => { composer.addImages([...event.target.files ?? []]); event.target.value = ""; }} />
      <Pressable ref={add} disabled={disabled || images.length + uploads.length >= MOST_IMAGES} aria-label={t("Attach images")}
        title={t("Paste a screenshot or attach an image")} onClick={() => picker.current?.click()}><ImagePlus size={16} /></Pressable>
    </div>
  </>;
}
