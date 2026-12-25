import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import type { Artifact } from "@/data";
import { t } from "@/i18n";
import { Cover, type CoverProps } from "./cover";
import { Icon } from "./icon";

interface Props extends Omit<CoverProps, "small"> { onPress: (artifact: Artifact) => void }

const kinds = { single: "Web page", folder: "Site folder", document: "Document" };

/** One artifact with a large picture. A screen reader gets it as one button. */
export const ArtifactCard = memo(function ArtifactCard({ onPress, ...props }: Props) {
  const { artifact } = props, { title, kind, own, author, updatedAt, official } = artifact;
  const who = own ? t("You") : author || t(kinds[kind]), when = ago(updatedAt);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[title, who, when.words, ...(official ? [t("Has an official version")] : [])].join(", ")}
      onPress={() => onPress(artifact)} className="active:opacity-70">
      <Cover {...props} />
      <Text numberOfLines={2} className="mt-2.5 text-[17px]/[23px] font-medium text-foreground">{title}</Text>
      <View className="mt-0.5 flex-row items-center">
        {/* Texts of their own: a name that turns the direction of writing does not reach what stands beside it. */}
        <Text numberOfLines={1} className="shrink text-[14px]/[20px] text-muted-foreground">{who}</Text>
        <Text className="text-[14px]/[20px] text-muted-foreground">{` · ${when.short}`}</Text>
        {official && <View className="ml-2"><Icon name="official" size={17} color="success" /></View>}
      </View>
    </Pressable>
  );
});

/** A pinned artifact on the shelf above the list. */
export const PinnedCard = memo(function PinnedCard({ onPress, ...props }: Props) {
  const { artifact } = props, { title, official } = artifact;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={official ? `${title}, ${t("Has an official version")}` : title} onPress={() => onPress(artifact)} className="w-35 active:opacity-70">
      <Cover {...props} small />
      <Text numberOfLines={1} className="mt-1.5 text-[14px]/[18px] font-medium text-foreground">{title}</Text>
    </Pressable>
  );
});
