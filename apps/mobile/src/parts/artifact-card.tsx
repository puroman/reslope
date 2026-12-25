import { memo, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import type { Artifact } from "@/data";
import { t } from "@/i18n";
import { Cover, type CoverProps } from "./cover";
import { Icon } from "./icon";

interface Props extends Omit<CoverProps, "small"> { onPress: (artifact: Artifact) => void }

const kinds = { single: "Web page", folder: "Site folder", document: "Document" };

/** Who made it and how long ago it changed, and all of it in words for a screen reader. */
function about({ title, kind, own, author, updatedAt, official }: Artifact) {
  const who = own ? t("You") : author || t(kinds[kind]), { short, words } = ago(updatedAt);
  return { who, when: short, words: [title, who, words, ...(official ? [t("Has an official version")] : [])].join(", ") };
}

const By = ({ who, when, children }: { who: string; when: string; children?: ReactNode }) => (
  <View className="mt-0.5 flex-row items-center">
    {/* Texts of their own: a name that turns the direction of writing does not reach what stands beside it. */}
    <Text numberOfLines={1} className="shrink text-[14px]/[20px] text-muted-foreground">{who}</Text>
    <Text className="text-[14px]/[20px] text-muted-foreground">{` · ${when}`}</Text>
    {children}
  </View>
);

/** One artifact with a large picture. A screen reader gets it as one button. */
export const ArtifactCard = memo(function ArtifactCard({ onPress, ...props }: Props) {
  const { artifact } = props, { who, when, words } = about(artifact);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={words} onPress={() => onPress(artifact)} className="active:opacity-70">
      <Cover {...props} />
      <Text numberOfLines={2} className="mt-2.5 text-[17px]/[23px] font-medium text-foreground">{artifact.title}</Text>
      <By who={who} when={when}>{artifact.official && <View className="ml-2"><Icon name="official" size={17} color="success" /></View>}</By>
    </Pressable>
  );
});

/** One artifact in a list that is close together. */
export const ArtifactRow = memo(function ArtifactRow({ onPress, ...props }: Props) {
  const { artifact } = props, { who, when, words } = about(artifact);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={words} onPress={() => onPress(artifact)} className="flex-row items-center gap-3 px-4 py-3 active:bg-bg-active">
      <View className="w-18"><Cover {...props} small /></View>
      <View className="flex-1">
        <Text numberOfLines={2} className="text-base/[21px] font-medium text-foreground">{artifact.title}</Text>
        <By who={who} when={when} />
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
