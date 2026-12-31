import { Grid2x2, Grid3x3, Rows3, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Separator } from "../design";
import { useUi } from "../runtime";

/** Large pictures (one in a row on a phone), small ones (two), or rows. */
export type FeedView = "large" | "small" | "table";
export const feedViews = [["large", "Large grid", <Grid2x2 key="icon" />], ["small", "Small grid", <Grid3x3 key="icon" />], ["table", "Table", <Rows3 key="icon" />]] as const;

export function DisplayMenu({ view, setView, sort, setSort, children }: {
  view: FeedView; setView(value: FeedView): void; sort?: string; setSort?(value: string): void;
  /** The filters. */
  children?: ReactNode;
}) {
  const { t } = useUi();
  return <Menu align="end" trigger={<Button className="lib-display" variant="ghost" size="sm" iconOnly title={t("Display")} aria-label={t("Display")}>
    <SlidersHorizontal aria-hidden="true" />
  </Button>}>
    <MenuRadioGroup value={view} onValueChange={setView}>
      {feedViews.map(([value, label, icon]) => <MenuRadioItem closeOnClick key={value} value={value} label={t(label)} icon={icon} />)}
    </MenuRadioGroup>
    {setSort && <Separator />}
    {setSort && <MenuRadioGroup value={sort} onValueChange={setSort}>
      <MenuRadioItem closeOnClick value="updated" label={t("Recently updated")} />
      <MenuRadioItem closeOnClick value="title" label={t("Title A–Z")} />
    </MenuRadioGroup>}
    {children}
  </Menu>;
}
