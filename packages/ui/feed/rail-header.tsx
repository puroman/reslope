import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { SearchField } from "../design/search-field";
import { readLocal, subscribeStore, writeLocal } from "../local-store";
import { useUi } from "../runtime";

const preference = "reslope:rail-collapsed";
/** Where the sidebar is a drawer: up to the `lg` breakpoint in tailwind.css. In rem as there, so that both follow the font size of the browser. */
const drawerQuery = "(max-width: 64rem)";
const no = () => false;
const readDrawer = () => window.matchMedia(drawerQuery).matches;
const readCollapsed = () => readLocal(preference) === "1";

function subscribeDrawer(notify: () => void) {
  const query = window.matchMedia(drawerQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function useFeedRail() {
  const narrow = useSyncExternalStore(subscribeDrawer, readDrawer, no);
  const stored = useSyncExternalStore(subscribeStore, readCollapsed, no);
  const [fallback, setFallback] = useState<boolean | null>(null);
  const railCollapsed = fallback ?? stored;
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pendingSearch = useRef<"focus" | "select" | null>(null);
  const toggleRail = useCallback(() => {
    if (readDrawer()) { setMobileRailOpen(open => !open); return; }
    const next = !railCollapsed;
    setFallback(writeLocal(preference, next ? "1" : "0") ? null : next);
  }, [railCollapsed]);
  const expanded = narrow ? mobileRailOpen : !railCollapsed;
  const focusSearch = useCallback((mode: "focus" | "select") => {
    const input = searchInputRef.current;
    input?.focus();
    if (mode === "select") input?.select();
  }, []);
  const openSearch = useCallback((select = false) => {
    const mode = select ? "select" : "focus";
    if (expanded) { focusSearch(mode); return; }
    pendingSearch.current = mode;
    if (readDrawer()) setMobileRailOpen(true);
    else setFallback(writeLocal(preference, "0") ? null : false);
  }, [expanded, focusSearch]);
  const toResults = useRef(false);
  /** Closes the drawer over what was found. In a wide window both are in sight already. */
  const showResults = () => {
    toResults.current = drawer;
    setMobileRailOpen(false);
  };
  // The page behind an open drawer is inert, so the focus moves with the drawer.
  const drawer = narrow && mobileRailOpen;
  useEffect(() => {
    if (!drawer) return;
    const rail = document.getElementById("feed-filters");
    if (!pendingSearch.current) rail?.focus();
    return () => {
      const now = document.activeElement, results = toResults.current && document.querySelector<HTMLElement>("#main .app-scroll");
      toResults.current = false;
      if (now && now !== document.body && !rail?.contains(now)) return;
      // In the desktop app the button is outside the page.
      (results || document.querySelector<HTMLElement>("[aria-controls=feed-filters]") || document.getElementById("main"))?.focus();
    };
  }, [drawer]);
  useEffect(() => {
    if (!pendingSearch.current || !expanded) return;
    focusSearch(pendingSearch.current);
    pendingSearch.current = null;
  }, [expanded, focusSearch]);

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const editing = target?.matches("input, textarea, select") || target?.isContentEditable;
      const modifier = event.metaKey || event.ctrlKey;
      if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open], [role=dialog]:not(.ds-toast)")) return;
      if ((modifier && event.key.toLowerCase() === "k") || (!editing && event.key === "/")) {
        event.preventDefault();
        openSearch(modifier);
      } else if (modifier && event.key === "\\") {
        event.preventDefault();
        toggleRail();
      } else if (event.key === "Escape" && mobileRailOpen && (!editing || (target === searchInputRef.current && !searchInputRef.current?.value))) {
        setMobileRailOpen(false);
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [mobileRailOpen, toggleRail, openSearch]);

  return { railCollapsed, mobileRailOpen, setMobileRailOpen, showResults, searchInputRef, toggleRail, drawer, expanded };
}

const never = () => () => {};
const onMac = () => /Mac|iP(?:hone|ad|od)/.test(navigator.platform);
/** Names a shortcut with the key that this computer has for it. */
export function useShortcut(key: string) {
  return useSyncExternalStore(never, onMac, () => true) ? `⌘${key}` : `Ctrl ${key}`;
}

export function RailSearch({ inputRef, value, change, enter }: { inputRef: RefObject<HTMLInputElement | null>; value: string; change: (query: string) => void; enter?: () => void }) {
  const { t } = useUi();
  return <SearchField ref={inputRef} value={value} onChange={event => change(event.target.value)}
    onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) enter?.(); }}
    placeholder={t("Search")} aria-label={t("Search artifacts")} shortcut={useShortcut("K")} />;
}
