import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { CommentAttachment } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Button, NativeDialog, Pressable, Skeleton } from "../design";
import { besideAvatar, plainButton, quietText } from "./classes";
import { commentHeaders } from "./comment-client";
import { useT } from "./locale";

/* What stands in the place of a picture. On touch screens everything here is 44px tall. */
const standIn = cn("flex min-h-10.5 max-w-40 items-center text-muted-foreground pointer-coarse:min-h-11");

/** Loads a picture with the reader's credential once it comes near the screen. The address is null when that failed. */
function usePicture(source: string, shareToken?: string) {
  const slot = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false), [attempt, setAttempt] = useState(0);
  const [picture, setPicture] = useState<{ of: string; url: string | null } | null>(null);
  const wanted = JSON.stringify([source, shareToken, attempt]);
  useEffect(() => {
    const watcher = new IntersectionObserver(entries => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      setNear(true);
      watcher.disconnect();
    }, { rootMargin: "160px" });
    watcher.observe(slot.current!);
    return () => watcher.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    const loading = new AbortController(), { signal } = loading;
    let url: string | null = null;
    void (async () => {
      try {
        const response = await fetch(source, { headers: commentHeaders(shareToken), cache: "no-store", signal });
        const file = response.ok && await response.blob();
        if (file && !signal.aborted) url = URL.createObjectURL(file);
      } catch { /* The reader can try again. */ }
      if (!signal.aborted) setPicture({ of: wanted, url });
    })();
    return () => { loading.abort(); if (url) URL.revokeObjectURL(url); };
  }, [near, source, shareToken, wanted]);
  return { slot, near, picture: picture?.of === wanted ? picture : null, retry: () => setAttempt(count => count + 1) };
}

export function CommentImage({ attachment: { id, name, width, height }, endpoint, shareToken }: { attachment: CommentAttachment; endpoint: string; shareToken?: string }) {
  const t = useT(), named = useId();
  const { slot, near, picture, retry } = usePicture(`${endpoint}/attachments/${encodeURIComponent(id)}`, shareToken);
  const small = useRef<HTMLButtonElement>(null), large = useRef<HTMLDialogElement>(null);
  return <span ref={slot} className={cn("comment-image-slot inline-block min-w-14.5 align-top pointer-coarse:min-h-11", quietText)}>
    <span id={named} className="sr-only">{name}</span>
    {!picture ? <span className={standIn}>{near && <span className="sr-only">{t("Loading…")}</span>}<Skeleton width="3.5rem" height="2.5rem" /></span>
      : !picture.url ? <span className="flex min-h-10.5 flex-wrap items-center gap-2" role="alert">{t("Could not load the image.")}<Button size="xs" aria-describedby={named} onClick={retry}>{t("Try again")}</Button></span>
        : <>
          <Pressable ref={small} className="comment-image-preview grid place-items-center overflow-hidden rounded-lg border border-border hover:opacity-90 pointer-coarse:min-h-11" aria-label={t("Preview image")} aria-describedby={named} onClick={() => large.current?.showModal()}>
            <img className="h-10 w-14 object-cover" src={picture.url} alt={name} width={width} height={height} />
          </Pressable>
          <NativeDialog ref={large} className="comment-image-dialog max-h-[calc(100dvh_-_--spacing(6))] max-w-[calc(100vw_-_--spacing(6))] rounded-xl border border-border bg-card px-3 pt-11 pb-3 text-foreground shadow-(--shadow-lg) backdrop:bg-(--color-scrim)" aria-label={t("Preview image")} aria-describedby={named} onClose={() => small.current?.focus()}
            onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }} onKeyDown={event => event.stopPropagation()}>
            <Button variant="ghost" size="sm" iconOnly className="absolute top-2 right-2 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11" aria-label={t("Close image preview")} onClick={() => large.current?.close()}><X /></Button>
            <img className="max-h-[calc(100dvh_-_--spacing(22.5))] rounded-sm object-contain" src={picture.url} alt={name} />
          </NativeDialog>
        </>}
  </span>;
}

export function CommentImages({ attachments = [], endpoint, shareToken }: { attachments?: CommentAttachment[]; endpoint: string; shareToken?: string }) {
  return attachments.length > 0 && <div className={cn("my-2 flex flex-wrap gap-2", besideAvatar)}>
    {attachments.map(image => <CommentImage key={image.id} attachment={image} endpoint={endpoint} shareToken={shareToken} />)}
  </div>;
}
