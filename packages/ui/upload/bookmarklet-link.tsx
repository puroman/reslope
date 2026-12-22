import { useEffect, useRef } from "react";
import { Bookmark } from "lucide-react";
import { useUi } from "../runtime";
import { bookmarkletSource, BOOKMARKLET_TARGET_PATH } from "./bookmarklet";

/** A menu item to drag to the bookmarks bar. A click opens the page that explains it. */
export default function BookmarkletLink() {
  const { t, path } = useUi();
  const link = useRef<HTMLAnchorElement>(null);
  // React refuses javascript: addresses, so the script is set on the element itself.
  useEffect(() => { link.current!.href = bookmarkletSource(location.origin + path("/").replace(/\/$/, "")); }, [path]);
  return <a ref={link} role="menuitem" className="upload-menu-item" href={path(BOOKMARKLET_TARGET_PATH)} draggable title={t("Drag it to your bookmarks bar")}>
    <Bookmark size={14} aria-hidden="true" /> {t("Publish this page")}
  </a>;
}
