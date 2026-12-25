import { Text, View } from "react-native";
import { Icon } from "./icon";
import type { IconName } from "./icons";

export interface NoticeProps {
  /** `problem` is something that does not work, `warning` something to decide. */
  kind: "problem" | "warning";
  icon: IconName;
  title: string;
  text: string;
}

/** Says on the page what is wrong and what helps. Whoever brings it up also has it read aloud. */
export function Notice({ kind, icon, title, text }: NoticeProps) {
  const warning = kind === "warning";
  return (
    <View className={`flex-row gap-2.5 px-4 py-3.5 ios:rounded-[18px] android:rounded-2xl ${warning ? "bg-warning/12 dark:bg-warning/16" : "bg-danger-subtle"}`}>
      <Icon name={icon} size={22} color={warning ? "warning-foreground" : "destructive"} />
      <View className="shrink grow gap-0.5">
        <Text className={`text-base/[22px] font-medium ${warning ? "text-warning-foreground" : "text-foreground"}`}>{title}</Text>
        <Text className="text-[15px]/[21px] text-text-secondary">{text}</Text>
      </View>
    </View>
  );
}
