import { Clock3, Globe, Hash, House, Pin, PinOff, Shapes, Users, X } from "lucide-react";
import { Button, MenuCheckboxItem, MenuGroup, MenuRadioGroup, MenuRadioItem, Separator, Submenu, Tooltip } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { onlyHere } from "@reslope/ui/sharing/only-here";
import { placeOf } from "./library-place";
import type { Collection } from "./presentation";
import type { PinnedCollections } from "./use-pinned-collections";

export const SCOPES = [
  ["owned", "My artifacts", House],
  ["collab", "Shared with you", Users],
  ["feed", "All artifacts", Shapes],
  ["pinned", "Pinned", Pin],
  ["recent", "Recent", Clock3],
  ["public", "Public", Globe],
] as const;

/** What narrows a place down. Old addresses still carry filters that have no control any more. */
export const FILTERS = ["q", "kind", "tag", "sharing", "include_drafts", "include_retired"];

/** The parts of the library in the menu. */
const PARTS = ["owned", "collab", "feed", "recent", "public"];
/** These have a row of their own in the sidebar, so nobody needs to pin them. */
const ROWS = ["owned", "collab"];
/** These say nothing about collections: the server answers Public for all of them, and Recent is a list in this browser, which has no tags either. */
const WHOLE = ["recent", "public"];
const isRecent = (params: URLSearchParams) => placeOf(params) === "recent";

/** The filter of an address in one form, to keep it and to know it again. Undefined for a whole place. */
export function filterIn(params: URLSearchParams) {
  const scope = placeOf(params), tags = isRecent(params) ? [] : [...new Set(params.getAll("tag"))].filter(Boolean).sort();
  const folder = !WHOLE.includes(scope) && params.get("folder");
  if (!tags.length && (!PARTS.includes(scope) || (folder ? scope === "feed" : ROWS.includes(scope)))) return undefined;
  // Tags and collections alone look through everything.
  const named = scope === "feed" ? !tags.length : PARTS.includes(scope) || scope === "collections";
  return "?" + new URLSearchParams([...named ? [["scope", scope]] : [], ...folder ? [["folder", folder]] : [], ...tags.map(tag => ["tag", tag])]);
}

export function filterName(address: string, folders: Collection[], t: (text: string) => string) {
  const params = new URLSearchParams(address), scope = params.get("scope");
  return [folders.find(({ id }) => id === params.get("folder"))?.name, scope && t(scope === "collections" ? "Collections" : SCOPES.find(([name]) => name === scope)?.[1] ?? scope), ...params.getAll("tag")].filter(Boolean).join(", ");
}

/** The filters in the menu above a list. `parts` is for artifacts. */
export function FilterItems({ params, tags, parts, change }: { params: URLSearchParams; tags: string[]; parts?: boolean; change: (patch: Record<string, string | string[]>) => void }) {
  const { t } = useUi(), picked = isRecent(params) ? [] : params.getAll("tag");
  const all = [...new Set([...tags, ...picked])].sort((a, b) => a.localeCompare(b));
  const offered = SCOPES.filter(([name]) => parts && PARTS.includes(name) && (!onlyHere() || name === "owned" || name === "recent") && !(WHOLE.includes(name) && params.has("folder")));
  if (!offered.length && !all.length) return null;
  return <><Separator /><MenuGroup label={t("Filters")}>
    {offered.length > 0 && <MenuRadioGroup value={placeOf(params)} onValueChange={(scope: string) => change({ scope, ...(scope === "recent" && { tag: "" }) })}>
      {offered.map(([name, label, Icon]) => <MenuRadioItem closeOnClick key={name} value={name} label={t(label)} icon={<Icon />} />)}
    </MenuRadioGroup>}
    {all.length > 0 && <Submenu label={t("Tags")} icon={<Hash />}>
      {all.map(tag => <MenuCheckboxItem closeOnClick key={tag} label={tag} checked={picked.includes(tag)}
        onCheckedChange={on => change({ tag: on ? [...picked, tag] : picked.filter(each => each !== tag), ...(isRecent(params) && { scope: "feed" }) })} />)}
    </Submenu>}
  </MenuGroup></>;
}

/** Beside the title, while a list is narrowed down: keep that in the sidebar, or end it. */
export function FilterActions({ filter, pins, clear }: { filter?: string; pins: PinnedCollections; clear: () => void }) {
  const { t } = useUi(), pinned = filter !== undefined && pins.has(filter), pin = t(pinned ? "Unpin from sidebar" : "Pin to sidebar");
  return <>
    {filter !== undefined && pins.mine && <Tooltip label={pin}><Button variant="ghost" size="sm" iconOnly aria-label={pin} onClick={() => pins.toggle(filter)}>{pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}</Button></Tooltip>}
    <Tooltip label={t("Clear filters")}><Button variant="ghost" size="sm" iconOnly aria-label={t("Clear filters")} onClick={clear}><X aria-hidden="true" /></Button></Tooltip>
  </>;
}
