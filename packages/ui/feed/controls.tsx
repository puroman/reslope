import { useState } from "react";
import { CheckSquare, File, FileText, LayoutGrid, List, Package, Rows3, SlidersHorizontal } from "lucide-react";
import { DIRECTORY_PAGE_SIZES, type DirectoryPageSize, type DirectorySiteKind, type FeedPage, type SharingFilter } from "@reslope/contracts/directory";
import { Count, Button, NavButton, TabList, Tabs, Tab, Popover, Field, Segmented, Select } from "../design";
import { useUi } from "../runtime";
import SharingHelp from "../sharing/sharing-help";
import { RailGroup } from "./rail-group";
import { TagRail } from "./tag-rail";
import type { DirectoryView } from "./core/navigation";

export type FeedView = DirectoryView;
type Display = {
  view: FeedView; setView(value: FeedView): void; pageSize: DirectoryPageSize; setPageSize(value: string): void;
  sort: string; setSort(value: string): void;
  selection?: { active: boolean; toggle(): void };
};

export function SortChoices() {
  const { t } = useUi();
  return <><option value="updated">{t("Recently updated")}</option><option value="title">{t("Title A–Z")}</option></>;
}

const displayRow = "col-span-full grid-cols-subgrid items-center gap-3";

export function DisplayMenu(options: Display) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const title = t("Display"), { selection } = options;
  const modes = [["grid", t("Grid"), LayoutGrid], ["feed", t("Feed"), Rows3], ["list", t("Table"), List]] as const;
  const trigger = <Button className="lib-display" variant="ghost" size="sm">
    <SlidersHorizontal aria-hidden="true" /><span className="max-sm:sr-only">{title}</span>
  </Button>;
  return <Popover open={open} onOpenChange={setOpen} align="end" trigger={trigger} label={title}>
    <div className="grid grid-cols-[max-content_minmax(0,1fr)] gap-3">
      <Field label={t("Layout")} className={displayRow}>
        <Segmented value={options.view} aria-label={t("View")} onValueChange={value => options.setView(value as FeedView)}
          options={modes.map(([value, label, Icon]) => ({ value, label, icon: <Icon aria-hidden="true" /> }))} />
      </Field>
      <Field label={t("Sort")} className={displayRow}>
        <Select value={options.sort} name="sort" onChange={e => options.setSort(e.currentTarget.value)}><SortChoices /></Select>
      </Field>
      <Field label={t("Results per page")} className={displayRow}>
        <Select value={options.pageSize} name="pageSize" onChange={e => options.setPageSize(e.currentTarget.value)}>
          {DIRECTORY_PAGE_SIZES.map(n => <option key={n} value={n}>{n}</option>)}
        </Select>
      </Field>
      {/* The bar of a phone has no room for it. */}
      {selection && <Button className="col-span-full sm:hidden" pressed={selection.active} onClick={() => { setOpen(false); selection.toggle(); }}>
        <CheckSquare aria-hidden="true" />{t("Select")}
      </Button>}
    </div>
  </Popover>;
}

type Format = { kind: DirectorySiteKind | "all"; counts: FeedPage["kindCounts"]; select(id: DirectorySiteKind): void };
export function FormatFilter({ counts, select, kind }: Format) {
  const { t } = useUi();
  const types = [["single", File, t("Web pages")], ["folder", Package, t("Packages")], ["document", FileText, t("Documents")]] as const;
  const items = types.flatMap(([key, Icon, label]) => {
    const active = key === kind;
    if (!active && counts[key] <= 0) return [];
    const node = <NavButton icon={<Icon />} current={active} onClick={() => select(key)} trailing={<Count>{counts[key]}</Count>}>{label}</NavButton>;
    return [{ key, active, node }];
  });
  return <RailGroup items={items} label={t("Format")} id="format" />;
}

type Tags = { tags: string[]; toggleTag(tag: string): void; groups: NonNullable<FeedPage["tagGroups"]>; counts: NonNullable<FeedPage["tagCounts"]> };
export const DirectoryFilters = ({ tags, toggleTag, ...rest }: Tags) => <TagRail {...rest} onToggle={toggleTag} active={tags} />;

type Sharing = { value: SharingFilter; counts: NonNullable<FeedPage["sharingCounts"]>; select(id: SharingFilter): void };
export function SharingFilters({ counts, value, select }: Sharing) {
  const { t } = useUi();
  const title = t("Sharing status");
  const choices = { all: t("All"), private: t("Private"), shared: t("Shared") };
  return <div className="flex items-center gap-1">
    <Tabs onValueChange={id => select(id as SharingFilter)} value={value}>
      <TabList aria-label={title}>{Object.entries(choices).map(([id, label]) =>
        <Tab value={id} key={id}>{label}<Count>{counts[id as SharingFilter]}</Count></Tab>)}</TabList>
    </Tabs>
    <SharingHelp label={title}>{t("Shared means others currently have access, not that a link has been sent.")}</SharingHelp>
  </div>;
}
