import { LayoutGrid, List, SlidersHorizontal } from "lucide-react";
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Separator } from "../design";
import { useUi } from "../runtime";

export type FeedView = "list" | "grid";

export function DisplayMenu({ view, setView, sort, setSort }: {
  view: FeedView; setView(value: FeedView): void; sort: string; setSort(value: string): void;
}) {
  const { t } = useUi();
  return <Menu align="end" trigger={<Button className="lib-display" variant="ghost" size="sm" iconOnly title={t("Display")} aria-label={t("Display")}>
    <SlidersHorizontal aria-hidden="true" />
  </Button>}>
    <MenuRadioGroup value={view} onValueChange={setView}>
      <MenuRadioItem closeOnClick value="grid" label={t("Grid")} icon={<LayoutGrid />} />
      <MenuRadioItem closeOnClick value="list" label={t("List")} icon={<List />} />
    </MenuRadioGroup>
    <Separator />
    <MenuRadioGroup value={sort} onValueChange={setSort}>
      <MenuRadioItem closeOnClick value="updated" label={t("Recently updated")} />
      <MenuRadioItem closeOnClick value="title" label={t("Title A–Z")} />
    </MenuRadioGroup>
  </Menu>;
}
