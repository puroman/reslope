import { useEffect, useId, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import type { CommentAttachment } from "@reslope/contracts/discussions/contracts";
import { NativeDialog, Pressable } from "../design";
import { commentHeaders } from "./comment-client";
import { useT } from "./locale";
import "./comment-images.css";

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
  return <span ref={slot} className="comment-image-slot">
    <span id={named} className="sr-only">{name}</span>
    {!picture ? <span className="comment-image-loading">{near && t("Loading image…")}</span>
      : !picture.url ? <Pressable className="comment-image-retry" aria-describedby={named} onClick={retry}><RefreshCw size={14} />{t("Image unavailable. Retry")}</Pressable>
        : <>
          <Pressable ref={small} className="comment-image-preview" aria-label={t("Preview image")} aria-describedby={named} onClick={() => large.current?.showModal()}>
            <img src={picture.url} alt={name} width={width} height={height} />
          </Pressable>
          <NativeDialog ref={large} className="comment-image-dialog" aria-label={t("Preview image")} aria-describedby={named} onClose={() => small.current?.focus()}
            onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }} onKeyDown={event => event.stopPropagation()}>
            <Pressable aria-label={t("Close image preview")} onClick={() => large.current?.close()}><X size={20} /></Pressable>
            <img src={picture.url} alt={name} />
          </NativeDialog>
        </>}
  </span>;
}

export function CommentImages({ attachments = [], endpoint, shareToken }: { attachments?: CommentAttachment[]; endpoint: string; shareToken?: string }) {
  return attachments.length > 0 && <div className="comment-images">
    {attachments.map(image => <CommentImage key={image.id} attachment={image} endpoint={endpoint} shareToken={shareToken} />)}
  </div>;
}
