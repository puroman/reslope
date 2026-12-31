import { scopes } from "@reslope/ui/templates/model";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import type { TemplateCard } from "@/data";
import { t } from "@/i18n";
import { Cover, type CoverProps } from "./cover";
import { rowClass, type Ends } from "./rows";

/** Who made it and when, or whose it is. `words` is the same for a screen reader. */
export function madeBy({ scope, author, madeAt }: Pick<TemplateCard, "scope" | "author" | "madeAt">) {
  const time = madeAt === undefined ? undefined : ago(madeAt), who = [t(scopes[scope]), ...author ? [author] : []];
  return { line: [...who, ...time ? [time.short] : []].join(" · "), words: [...who, ...time ? [time.words] : []].join(", ") };
}

type Props = Omit<CoverProps, "small" | "artifact"> & { template: TemplateCard; onPress: (template: TemplateCard) => void };

/** A template among what a search finds. */
export const TemplateRow = memo(function TemplateRow({ template, first, last, onPress, ...cover }: Props & Ends) {
  const { title, picture } = template, { line, words } = madeBy(template);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${t("Template")}, ${words}`} onPress={() => onPress(template)} className={`${rowClass({ first, last })} py-3 android:py-2`}>
      <View className="w-18"><Cover {...cover} artifact={picture} small="row" /></View>
      <View className="flex-1">
        <Text numberOfLines={2} className="text-base/5.25 font-medium text-foreground">{title}</Text>
        <Text numberOfLines={1} className="mt-0.5 text-sm text-muted-foreground">{t("Template")} · {line}</Text>
      </View>
    </Pressable>
  );
});
