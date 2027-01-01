import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { flushSync } from "react-dom";
import { SearchField } from "../design/search-field";
import { readLocal, subscribeStore, writeLocal } from "../local-store";
import { useUi } from "../runtime";

const preference = "reslope:rail-collapsed";
/** Where the sidebar is a drawer: up to the `lg` breakpoint in tailwind.css. In rem as there, so that both follow the font size of the browser. */
const drawerQuery = "(max-width: 64rem)";
const no = () => false, yes = () => true;
const readDrawer = () => window.matchMedia(drawerQuery).matches;
const readCollapsed = () => readLocal(preference) === "1";

/**
 * With `mobile`, a narrow page is laid out as in the phone app: its drawer has a Search button instead of the field, which then opens above the list.
 * The desktop app keeps the field in its sidebar at every width.
 * With `over` it is a drawer at every width, as over an artifact.
 */
export function useFeedRail({ mobile = false, over = false } = {}) {
  const isDrawer = over ? yes : readDrawer;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searching, setSearching] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  /** The cursor in the field, while the field moves between the sidebar and the page. */
  const typing = useRef<[number | null, number | null] | null>(null);
  /** Changes only below, after the cursor is known. Any other render could come first. */
  const width = useRef<boolean | null>(null);
  const readNarrow = useCallback(() => width.current ??= isDrawer(), [isDrawer]);
  const subscribeDrawer = useCallback((notify: () => void) => {
    if (over) return () => {};
    const query = window.matchMedia(drawerQuery);
    width.current = query.matches;
    const remember = (input: HTMLInputElement) => { typing.current = [input.selectionStart, input.selectionEnd]; };
    /** The browser may take the focus from the hidden sidebar before it says that the width changed. */
    const left = ({ target }: FocusEvent) => {
      if (target instanceof HTMLInputElement && target === searchInputRef.current && query.matches !== width.current) remember(target);
    };
    const turned = () => {
      const input = searchInputRef.current;
      if (input && input === document.activeElement) remember(input);
      if (mobile) setSearching(typing.current !== null || Boolean(input?.value));
      // Here the field stays in the sidebar, which would close over somebody who types.
      else if (query.matches) flushSync(() => setMobileRailOpen(typing.current !== null));
      width.current = query.matches;
      notify();
    };
    query.addEventListener("change", turned);
    document.addEventListener("focusout", left);
    return () => {
      query.removeEventListener("change", turned);
      document.removeEventListener("focusout", left);
    };
  }, [mobile, over]);
  const narrow = useSyncExternalStore(subscribeDrawer, readNarrow, over ? yes : no), phone = mobile && narrow;
  useEffect(() => {
    if (!typing.current) return;
    searchInputRef.current?.focus();
    searchInputRef.current?.setSelectionRange(...typing.current);
    typing.current = null;
  }, [narrow]);
  const stored = useSyncExternalStore(subscribeStore, readCollapsed, no);
  const [fallback, setFallback] = useState<boolean | null>(null);
  const railCollapsed = fallback ?? stored;
  const pendingSearch = useRef<"focus" | "select" | null>(null);
  const toggleRail = useCallback(() => {
    if (isDrawer()) { setMobileRailOpen(open => !open); return; }
    const next = !railCollapsed;
    setFallback(writeLocal(preference, next ? "1" : "0") ? null : next);
  }, [railCollapsed, isDrawer]);
  const expanded = narrow ? mobileRailOpen : !railCollapsed;
  const focusSearch = useCallback((mode: "focus" | "select") => {
    const input = searchInputRef.current;
    input?.focus();
    if (mode === "select") input?.select();
  }, []);
  const openSearch = useCallback((select = false) => {
    const mode = select ? "select" : "focus";
    if (mobile && isDrawer()) {
      // A phone shows its keyboard only for a field that takes the focus during the tap.
      flushSync(() => { setMobileRailOpen(false); setSearching(true); });
      focusSearch(mode);
      return;
    }
    if (expanded) { focusSearch(mode); return; }
    pendingSearch.current = mode;
    if (isDrawer()) setMobileRailOpen(true);
    else setFallback(writeLocal(preference, "0") ? null : false);
  }, [expanded, focusSearch, mobile, isDrawer]);
  const toResults = useRef(false);
  /** Closes the drawer over what was found. In a wide window both are in sight already. */
  const showResults = () => {
    toResults.current = drawer;
    setMobileRailOpen(false);
    if (phone) document.querySelector<HTMLElement>("#main .app-scroll")?.focus();
  };
  /** Puts the empty field of a narrow page away. */
  const closeSearch = () => setSearching(false);
  // The page behind an open drawer is inert, so the focus moves with the drawer.
  const drawer = narrow && mobileRailOpen;
  useEffect(() => {
    if (!drawer) return;
    const rail = document.getElementById("feed-filters");
    if (!pendingSearch.current && !rail?.contains(document.activeElement)) rail?.focus();
    return () => {
      const now = document.activeElement, results = toResults.current && document.querySelector<HTMLElement>("#main .app-scroll");
      toResults.current = false;
      // In a window that became wide, the sidebar is still open and keeps the keyboard.
      if (now && now !== document.body && !(rail?.inert && rail.contains(now))) return;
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
      } else if (event.key === "Escape" && phone && target === searchInputRef.current && !searchInputRef.current?.value) {
        document.querySelector<HTMLElement>("[aria-controls=feed-filters]")?.focus();
        setSearching(false);
      } else if (event.key === "Escape" && mobileRailOpen && (!editing || (target === searchInputRef.current && !searchInputRef.current?.value))) {
        setMobileRailOpen(false);
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [mobileRailOpen, phone, toggleRail, openSearch]);

  return { railCollapsed, mobileRailOpen, setMobileRailOpen, showResults, searchInputRef, toggleRail, drawer, narrow, expanded, phone, searching, openSearch, closeSearch };
}

const never = () => () => {};
const onMac = () => /Mac|iP(?:hone|ad|od)/.test(navigator.platform);
/** Names a shortcut with the key that this computer has for it. */
export function useShortcut(key: string) {
  return useSyncExternalStore(never, onMac, () => true) ? `⌘${key}` : `Ctrl ${key}`;
}

export function RailSearch({ inputRef, value, change, enter }: { inputRef: RefObject<HTMLInputElement | null>; value: string; change: (query: string) => void; enter?: () => void }) {
  const { t } = useUi();
  return <SearchField quiet ref={inputRef} value={value} onChange={event => change(event.target.value)}
    onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) enter?.(); }}
    placeholder={t("Search")} aria-label={t("Search artifacts")} shortcut={useShortcut("K")} />;
}
