import { useMemo, useState } from "react";
import { FlatList, Pressable, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { findEmoji } from "@/emoji";
import { t } from "@/i18n";
import { useKeyboardHeight } from "@/parts/keyboard";
import { spaceStep } from "@/theme";

/** A larger one than this would leave too few in a row. */
const largest = 1.6, edge = spaceStep(3);

/** Every emoji in its group, and a field that finds them. The list draws only the rows near the screen. */
export function EmojiList({ chosen, onChoose }: { /** The person has these already. */ chosen: string[]; onChoose: (emoji: string) => void }) {
  const { fontScale, height: screen } = useWindowDimensions(), typing = useKeyboardHeight() > 0, { bottom } = useSafeAreaInsets(), [text, setText] = useState(""), [width, setWidth] = useState(0);
  const height = 48 * Math.min(Math.max(fontScale, 1), largest), across = Math.max(1, Math.floor((width - 2 * edge) / height));
  // On a turned phone the keyboard leaves room for one row below the field, and a name would take it. On an iPhone also the space around the field.
  const named = !(typing && screen < 480);
  // A name, or the emoji of one row.
  const rows = useMemo(() => findEmoji(text).flatMap(({ name, emoji }) => [...named ? [name] : [], ...Array.from({ length: Math.ceil(emoji.length / across) }, (_, at) => emoji.slice(at * across, (at + 1) * across))]), [text, across, named]);
  return (
    <View className="flex-1" onLayout={({ nativeEvent: { layout } }) => setWidth(layout.width)}>
      <TextInput accessibilityLabel={t("Search emoji")} placeholder={t("Search emoji")} value={text} onChangeText={setText} placeholderTextColorClassName="accent-muted-foreground" cursorColorClassName="accent-ring" selectionColorClassName="accent-ring"
        autoCapitalize="none" autoCorrect={false} returnKeyType="search" disableFullscreenUI clearButtonMode="while-editing" className={`mx-4 my-2 min-h-12 rounded-full border border-border-field px-4 py-2 text-base/5.25 text-foreground focus:border-ring ${named ? "" : "ios:my-0"}`} />
      {rows.length === 0 ? <Text accessibilityLiveRegion="polite" className="px-5 py-10 text-center text-base text-text-secondary">{t("No emoji found")}</Text> : width > 0 && (
        <FlatList data={rows} keyExtractor={row => typeof row === "string" ? row : row[0]!} initialNumToRender={14} windowSize={5} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" nestedScrollEnabled automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ paddingHorizontal: edge, paddingBottom: bottom }} renderItem={({ item: row }) => typeof row === "string"
            ? <Text accessibilityRole="header" className="px-1 pt-3 pb-1 text-sm font-medium text-text-secondary">{row}</Text>
            : (
              <View className="flex-row">
                {row.map(emoji => (
                  // The phone has a name for each in the language of the person.
                  <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={emoji} aria-selected={chosen.includes(emoji)} onPress={() => onChoose(emoji)} style={{ width: (width - 2 * edge) / across, height }}
                    className={`items-center justify-center rounded-xl border active:bg-bg-active ${chosen.includes(emoji) ? "border-ring bg-accent-subtle" : "border-transparent"}`}>
                    <Text maxFontSizeMultiplier={largest} className="text-emoji text-foreground">{emoji}</Text>
                  </Pressable>
                ))}
              </View>
            )} />
      )}
    </View>
  );
}
