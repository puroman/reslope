import { useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { useData, type Library } from "@/data";
import { filterOf, parts, sameFilter, type Filter, type Part } from "@/filters";
import { t } from "@/i18n";
import type { HeaderMenu } from "@/parts/header";
import { Icon } from "@/parts/icon";
import type { IconName } from "@/parts/icons";
import { useLayoutMenu } from "@/parts/layout-menu";

const partIcons: Record<Part, IconName> = { owned: "person", collab: "people", recent: "history", public: "browser" };
const partName = (part: Part) => ({ owned: t("Yours"), collab: t("Shared with you"), recent: t("Recent"), public: t("Public") })[part];
export const filterIcon = ({ part, folder, collections }: Filter): IconName => folder || collections ? "collections" : part ? partIcons[part] : "tag";
/** Without the place that it is in, for a page that says so itself. */
const filterName = ({ part, tags }: Filter) => [...part ? [partName(part)] : [], ...tags].join(", ");
export const wholeName = (filter: Filter) => [...filter.folder ? [filter.folder.name] : filter.collections ? [t("Collections")] : [], filterName(filter)].join(", ");

export function useFilterPins(library: Library) {
  const { filterPins } = useData(), pins = useSyncExternalStore(filterPins.subscribe, () => filterPins.of(library));
  return { pins, save: (next: Filter[]) => filterPins.set(library, next) };
}

interface Place {
  filter?: Filter;
  onFilter: (next?: Filter) => void;
}

/** The menu of a list: its layout, and what narrows it down. `where` is what a filter from here belongs to. */
export function useListMenu({ view, tags, where, filter, onFilter }: Place & { view: string; tags: string[]; where?: Pick<Filter, "folder" | "collections"> }): HeaderMenu {
  const menu = useLayoutMenu(view), now = filter ?? { ...where, tags: [] }, set = (next: Partial<Filter>) => onFilter(filterOf({ ...now, ...next }));
  // The server answers Public for all collections, and this phone does not know in which one a recent artifact is, nor its tags.
  const offered = where?.collections ? [] : where?.folder ? parts.slice(0, 2) : parts;
  const all = [...new Set([...tags, ...now.tags])].sort((a, b) => a.localeCompare(b));
  if (!offered.length && !all.length) return menu;
  return { ...menu, also: {
    title: t("Filters"),
    items: offered.map(part => ({ title: partName(part), icon: partIcons[part], on: now.part === part, onPress: () => set({ part: now.part === part ? undefined : part, ...(part === "recent" && { tags: [] }) }) })),
    ...(all.length > 0 && { more: { title: t("Tags"), icon: "tag" as const, items: all.map(tag => {
      const on = now.tags.includes(tag);
      return { title: tag, on, onPress: () => set({ tags: on ? now.tags.filter(each => each !== tag) : [...now.tags, tag], ...(now.part === "recent" && { part: undefined }) }) };
    }) } }),
  } };
}

const Tool = ({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="size-11 items-center justify-center rounded-full active:bg-bg-active">
    <Icon name={icon} size={20} color="text-secondary" />
  </Pressable>
);

/** Above a list that is narrowed down: by what, a pin that keeps it in the sidebar, and the way out. */
export function FilterLine({ library, filter, onFilter }: Place & { library: Library; filter: Filter }) {
  const { pins, save } = useFilterPins(library), pinned = pins.some(pin => sameFilter(pin, filter));
  return (
    <View className="-my-2 flex-row items-center">
      <Text accessibilityRole="header" numberOfLines={1} className="mr-1 shrink text-[17px]/[22px] font-semibold text-foreground">{filterName(filter)}</Text>
      <Tool icon={pinned ? "pin-off" : "pin"} label={pinned ? t("Unpin from sidebar") : t("Pin to sidebar")} onPress={() => save(pinned ? pins.filter(pin => !sameFilter(pin, filter)) : [...pins, filter])} />
      <Tool icon="close" label={t("Clear filters")} onPress={() => onFilter()} />
    </View>
  );
}
