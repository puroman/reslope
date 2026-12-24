import { useEffect, useRef, useState } from "react";
import { Bookmark } from "lucide-react";
import { cn } from "../cn";
import { ButtonLink } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { bookmarkletSource, BOOKMARKLET_TARGET_PATH } from "./bookmarklet";

/** A button to drag to the bookmarks bar. Pressed here, it would publish this very page, so it explains itself instead. */
export default function BookmarkletLink() {
  const { t, path } = useUi();
  const link = useRef<HTMLAnchorElement>(null), [pressed, setPressed] = useState(false);
  // React refuses javascript: addresses, so the script is set on the element itself.
  useEffect(() => { link.current!.href = bookmarkletSource(location.origin + path("/").replace(/\/$/, "")); }, [path]);
  return <div className="grid max-w-56 justify-items-end">
    <ButtonLink ref={link} href={path(BOOKMARKLET_TARGET_PATH)} role="button" draggable title={t("Drag it to your bookmarks bar")}
      onClick={event => { event.preventDefault(); setPressed(true); }}
      onKeyDown={event => { if (event.key === " ") { event.preventDefault(); setPressed(true); } }}>
      <Bookmark size={16} aria-hidden="true" /> {t("Publish this page")}
    </ButtonLink>
    <p role="status" className={cn("m-0 text-end text-foreground not-empty:mt-2", smallText)}>{pressed && t("Drag this button to your bookmarks bar. It works from there, not here.")}</p>
  </div>;
}
