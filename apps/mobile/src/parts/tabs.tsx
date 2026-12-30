import { SegmentedControl } from "@expo/ui/community/segmented-control";

export interface TabsProps {
  names: string[];
  current: number;
  onChange: (index: number) => void;
}

/** A choice between lists of the same page. An iPhone has it at the top of each list, where it scrolls away. */
export const Tabs = ({ names, current, onChange }: TabsProps) =>
  <SegmentedControl values={names} selectedIndex={current} onChange={({ nativeEvent }) => onChange(nativeEvent.selectedSegmentIndex)} />;
