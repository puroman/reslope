import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import "./tabs.css";

export const Tabs = BaseTabs.Root;

export function TabList(props: Omit<BaseTabs.List.Props, "className">) {
  return <BaseTabs.List {...props} className="ds-tabs" />;
}

export function Tab(props: Omit<BaseTabs.Tab.Props, "className">) {
  return <BaseTabs.Tab {...props} className="ds-tab" />;
}

export function TabPanel(props: Omit<BaseTabs.Panel.Props, "className">) {
  return <BaseTabs.Panel {...props} className="ds-tab-panel" />;
}
