import { layouts, useData } from "@/data";
import { t } from "@/i18n";
import type { HeaderMenu } from "./header-menu";

/** The layout of a view: its own, or the one from Settings. */
export function useLayout(view: string) {
  const { layout, layouts: own } = useData();
  return own[view] ?? layout;
}

/** The button in the header that sets it. */
export function useLayoutMenu(view: string): HeaderMenu {
  const { setLayout } = useData(), now = useLayout(view), names = { large: t("Large grid"), small: t("Small grid"), table: t("Table") };
  return { icon: "display", label: t("Display"), items: layouts.map(layout => ({ title: names[layout], icon: layout, on: layout === now, onPress: () => setLayout(layout, view) })) };
}
