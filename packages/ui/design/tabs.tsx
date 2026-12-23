import { Tabs as BaseTabs } from "@base-ui/react/tabs";

export const Tabs = BaseTabs.Root;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";

export function TabList(props: Omit<BaseTabs.List.Props, "className">) {
  return <BaseTabs.List {...props} className="ds-tabs flex flex-wrap gap-0.5 data-[orientation=vertical]:flex-col" />;
}

export function Tab(props: Omit<BaseTabs.Tab.Props, "className">) {
  return <BaseTabs.Tab {...props} className={`ds-tab box-border inline-flex min-h-8 cursor-pointer appearance-none items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2 py-0 font-sans text-base font-medium text-(--color-text-secondary) hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:text-(--color-text-disabled) aria-selected:border-border aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-(--shadow-xs) sm:min-h-7 sm:text-sm forced-colors:aria-selected:underline ${focusRing}`} />;
}

export function TabPanel(props: Omit<BaseTabs.Panel.Props, "className">) {
  return <BaseTabs.Panel {...props} className={`ds-tab-panel ${focusRing}`} />;
}
