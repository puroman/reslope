import { Pressable, Text } from "react-native";
import { t } from "@/i18n";

/** A line in a list where a part of it did not come. The whole line asks for it again. */
export function Again({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-12 flex-row flex-wrap items-center justify-center gap-x-1.5 active:opacity-60">
      <Text className="text-base text-text-secondary">{text}</Text>
      <Text className="text-base font-medium text-foreground">{t("Try again")}</Text>
    </Pressable>
  );
}
