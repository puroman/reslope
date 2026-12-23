import { useEffect, useRef } from "react";
import { Bookmark } from "lucide-react";
import { ButtonLink } from "../design";
import { useUi } from "../runtime";
import { bookmarkletSource, BOOKMARKLET_TARGET_PATH } from "./bookmarklet";

/** A menu item to drag to the bookmarks bar. A click opens the page that explains it. */
export default function BookmarkletLink() {
  const { t, path } = useUi();
  const link = useRef<HTMLAnchorElement>(null);
  // React refuses javascript: addresses, so the script is set on the element itself.
  useEffect(() => { link.current!.href = bookmarkletSource(location.origin + path("/").replace(/\/$/, "")); }, [path]);
  return <ButtonLink ref={link} role="menuitem" variant="menu" href={path(BOOKMARKLET_TARGET_PATH)} draggable title={t("Drag it to your bookmarks bar")}>
    <Bookmark size={16} aria-hidden="true" /> {t("Publish this page")}
  </ButtonLink>;
}
