import { createContext, memo, useContext, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import type { Copy } from "@/copies";
import { useData, type Artifact } from "@/data";
import { t } from "@/i18n";
import { Cover, type CoverProps } from "./cover";
import { HeldMenu, type HeldMenuProps } from "./held-menu";
import { Icon } from "./icon";
import { rowClass, type Ends } from "./rows";
import { shortcutLabel, useShortcut } from "./shortcut-provider";

interface Props extends Omit<CoverProps, "small" | "artifact"> {
  artifact: Artifact;
  onPress: (artifact: Artifact) => void;
  /** Pins it, or unpins it if it is pinned. */
  onPin: (artifact: Artifact) => void;
  onShare: (artifact: Artifact) => void;
}

/** What the phone keeps of the library around the cards, and what a card's menu does with it. Without it, or until the phone has looked, the menu has nothing of that. */
export const Kept = createContext<{ copies?: Copy[]; onTemplate?: (slug: string) => void; onKeep: (artifact: Artifact) => void; onRemove: (copy: Copy) => void } | undefined>(undefined);
const useCopy = ({ slug }: Artifact) => useContext(Kept)?.copies?.find(copy => copy.slug === slug);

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

/** A lifted card needs a ground around it, which must not move the card in the list. */
const ground = "ios:-m-2 ios:rounded-3xl ios:bg-background ios:p-2";

/** What a tap does, and the menu. A screen reader gets all of it as one button that has the menu's items as its actions. */
function Card({ library, artifact, onPress, onPin, onShare, words, dots, className, children }: Omit<Props, "queue" | "round"> & { words: string; dots?: boolean; className: string; children: ReactNode }) {
  const { pinned, page } = artifact, kept = useContext(Kept), copy = useCopy(artifact), shortcut = useShortcut(), { isUnlocked } = useData();
  const items: HeldMenuProps["items"] = [
    pinned ? { id: "pin", title: t("Unpin"), icon: "pin-off" } : { id: "pin", title: t("Pin"), icon: "pin" },
    ...(copy ? [{ id: "remove", title: t("Remove offline copy"), icon: "offline-off" } as const] : kept?.copies && !isUnlocked(library, artifact.slug) ? [{ id: "keep", title: t("Keep offline"), icon: "offline" } as const] : []),
    ...(artifact.own && !artifact.inactive && kept?.onTemplate ? [{ id: "template", title: t("Save as template"), icon: "document" } as const] : []),
    ...(shortcut && !artifact.inactive ? [{ id: "shortcut", title: shortcutLabel(), icon: "external" } as const] : []),
    { id: "share", title: t("Share"), icon: "share" },
  ];
  const onItem = (id: string) => {
    if (id === "shortcut") return shortcut?.({ library, slug: artifact.slug, title: artifact.title });
    if (id === "template") return kept?.onTemplate?.(artifact.slug);
    if (id === "remove") { if (copy) kept!.onRemove(copy); } else (id === "pin" ? onPin : id === "keep" ? kept!.onKeep : onShare)(artifact);
  };
  return (
    <HeldMenu address={library.baseUrl + page} onPress={() => onPress(artifact)} items={items} onItem={onItem} dots={dots}>
      <Pressable accessibilityRole="button" accessibilityLabel={copy ? `${words}, ${t("Available offline")}` : words} accessibilityActions={items.map(({ id, title }) => ({ name: id, label: title }))}
        onAccessibilityAction={({ nativeEvent }) => onItem(nativeEvent.actionName)} className={className}>{children}</Pressable>
    </HeldMenu>
  );
}

/** One artifact with a large picture, or with a smaller one in two columns. */
export const ArtifactCard = memo(function ArtifactCard({ half, ...props }: Props & { half?: boolean }) {
  const { artifact } = props, { who, when, words } = about(artifact), copy = useCopy(artifact);
  return (
    <Card {...props} words={words} dots className={`${ground} active:opacity-70`}>
      <Cover {...props} />
      <View className="android:pr-9">
        <Text numberOfLines={2} className={`font-medium text-foreground ${half ? "mt-2 text-[15px]/[20px]" : "mt-2.5 text-[17px]/[23px]"}`}>{artifact.title}</Text>
        <By who={who} when={when}>
          {artifact.official && <View className="ml-2"><Icon name="official" size={17} color="success" /></View>}
          {copy && <View className="ml-2"><Icon name="kept" size={17} color="muted-foreground" /></View>}
        </By>
      </View>
    </Card>
  );
});

/** One artifact in a list that is close together. */
export const ArtifactRow = memo(function ArtifactRow({ first, last, ...props }: Props & Ends) {
  const { artifact } = props, { who, when, words } = about(artifact);
  return (
    <Card {...props} words={words} className={`${rowClass({ first, last })} py-3 ios:bg-background android:py-2`}>
      <View className="w-18"><Cover {...props} small="row" /></View>
      <View className="flex-1">
        <Text numberOfLines={2} className="text-base/[21px] font-medium text-foreground">{artifact.title}</Text>
        <By who={who} when={when} />
      </View>
    </Card>
  );
});

/** A pinned artifact on the shelf above the list. */
export const PinnedCard = memo(function PinnedCard(props: Props) {
  const { title, official } = props.artifact;
  return (
    <Card {...props} words={official ? `${title}, ${t("Has an official version")}` : title} className={`${ground} w-35 ios:w-39 active:opacity-70`}>
      <Cover {...props} small="shelf" />
      <Text numberOfLines={1} className="mt-1.5 text-[14px]/[18px] font-medium text-foreground">{title}</Text>
    </Card>
  );
});
