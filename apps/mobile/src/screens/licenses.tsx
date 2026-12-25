import { FlatList, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { t } from "@/i18n";
import { readLicenses } from "@/licenses";
import { Header, useScrollSpace } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { endsOf, rowClass, RowGap } from "@/parts/rows";

/** Every part that the app is made of. */
export function LicenseList({ onPart }: { onPart: (name: string) => void }) {
  const space = useScrollSpace(), { parts } = readLicenses();
  return (
    <View className="flex-1 bg-background">
      <Header title={t("Licenses")} />
      <FlatList
        data={parts}
        keyExtractor={part => part.name}
        renderItem={({ item: { name, license }, index }) => (
          <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${license}`} onPress={() => onPart(name)} className={`${rowClass(endsOf(index, parts.length))} py-2 android:py-2.5`}>
            <View className="flex-1">
              <Text className="text-base/[21px] font-medium text-foreground">{name}</Text>
              <Text className="text-[14px]/[19px] text-muted-foreground">{license}</Text>
            </View>
            {Platform.OS === "ios" && <Icon name="forward" size={16} color="muted-foreground" />}
          </Pressable>
        )}
        ItemSeparatorComponent={RowGap}
        contentContainerStyle={{ paddingTop: space.top + 8, paddingBottom: space.bottom + 24 }}
        contentInsetAdjustmentBehavior="automatic"
        initialNumToRender={16}
      />
    </View>
  );
}

/** The texts of one part. */
export function License({ name }: { name: string }) {
  const space = useScrollSpace(), { parts, texts } = readLicenses();
  const paragraphs = parts.find(part => part.name === name)?.texts.flatMap(place => texts[place]!.split("\n\n")) ?? [];
  return (
    <View className="flex-1 bg-background">
      <Header title={name} />
      <ScrollView className="flex-1" contentContainerClassName="gap-3.5 px-4" contentContainerStyle={{ paddingTop: space.top + 8, paddingBottom: space.bottom + 24 }} contentInsetAdjustmentBehavior="automatic">
        {/* In paragraphs: with large text a whole license would be one view of many screens, which a phone may not draw. */}
        {paragraphs.map((paragraph, index) => <Text key={index} selectable className="text-[15px]/[22px] text-text-secondary">{paragraph}</Text>)}
      </ScrollView>
    </View>
  );
}
