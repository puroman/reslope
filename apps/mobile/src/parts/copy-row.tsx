import { Pressable, Text, View, type PressableProps } from "react-native";
import type { Copy } from "@/copies";
import type { Library } from "@/data";
import { t } from "@/i18n";
import { bytesText } from "@/size";
import { Cover } from "./cover";
import type { CoverQueue } from "./cover-queue";

interface Props extends PressableProps {
  library: Library;
  copy: Copy;
  queue: CoverQueue;
  /** Something to know about it. */
  note?: string;
}

/** What the phone keeps of an artifact: its picture, version and size. */
export function CopyRow({ library, copy, queue, note, ...press }: Props) {
  const { title, number, size } = copy, takes = bytesText(size);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[title, number !== undefined && t("Version {n}", { n: number }), takes, note].filter(Boolean).join(", ")} {...press}>
      <View className="w-18"><Cover library={library} artifact={copy} queue={queue} round={0} small="row" /></View>
      <View className="flex-1">
        <Text numberOfLines={2} className="text-base/[21px] font-medium text-foreground">{title}</Text>
        <Text className="mt-0.5 text-[14px]/[20px] text-muted-foreground">{number === undefined ? takes : `v${number} · ${takes}`}</Text>
        {note && <Text className="text-[14px]/[20px] text-warning-foreground">{note}</Text>}
      </View>
    </Pressable>
  );
}
