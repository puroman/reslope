import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/parts/icon";
import { Sheet } from "@/parts/sheet";
import { comments, versions } from "./data";
import { useMarker } from "./marker";

// The sheets that lie over a page, as the prototype uses them, over plain content. The real screens replace them.
const nothing = () => {};

const avatars = ["bg-avatar-4", "bg-avatar-5", "bg-avatar-6", "bg-avatar-3"];

export function Reader({ sheet }: { sheet: "versions" | "half" | "full" }) {
  const [versionsOpen, setVersionsOpen] = useState(sheet === "versions");
  const [commentsOpen, setCommentsOpen] = useState(sheet === "half" || sheet === "full");
  const [version, setVersion] = useState("Version 4");
  const inSheet = useMarker(sheet === "versions" ? "reader-versions" : sheet === "full" ? "comments-full" : "comments-list");
  return (
    <>
      <Report />
      <Sheet open={versionsOpen} onClose={() => setVersionsOpen(false)} title="Versions" testID={inSheet}>
        {versions.map(({ name, about, official }) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityState={{ selected: version === name }}
            onPress={() => { setVersion(name); setVersionsOpen(false); }}
            className="min-h-14 flex-row items-center gap-3 px-6 py-2.5 active:bg-bg-active"
          >
            <View className="flex-1">
              <View className="flex-row flex-wrap items-center gap-x-2">
                <Text className="text-base text-foreground">{name}</Text>
                {official && <View className="flex-row items-center gap-1"><Icon name="official" size={16} color="success" /><Text className="text-[14px]/[20px] text-success">Official</Text></View>}
              </View>
              <Text className="text-[14px]/[20px] text-text-secondary">{about}</Text>
            </View>
            {version === name && <Icon name="check" size={20} color="accent-text" />}
          </Pressable>
        ))}
      </Sheet>
      <Sheet
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        title="Comments"
        count={comments.length}
        button={{ icon: "filter", label: "Filter", onPress: nothing }}
        resizable={sheet === "full" ? "full" : "half"}
        footer={<CommentField />}
        testID={inSheet}
      >
        {comments.map(({ who, when, spot, text, replies, unread }, index) => (
          <View key={who} className="flex-row gap-3 px-5 py-3">
            <View className={`size-8 items-center justify-center rounded-full ${avatars[index]}`} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Text allowFontScaling={false} className="text-[13px]/[18px] font-medium text-on-avatar">{who[0]}</Text>
            </View>
            <View className="flex-1 gap-1">
              <View className="flex-row items-center gap-2">
                <View className="flex-1 flex-row flex-wrap items-center gap-x-2">
                  <Text className="text-[15px]/[20px] font-medium text-foreground">{who}</Text>
                  <Text className="text-[13px]/[18px] text-text-secondary">{when}</Text>
                </View>
                {unread && <View accessible accessibilityLabel="Unread" className="size-2.5 rounded-full bg-brand" />}
              </View>
              {spot && <Text className="border-l-2 border-brand pl-2 text-[14px]/[20px] text-text-secondary">{spot}</Text>}
              <Text className="text-[15px]/[21px] text-foreground">{text}</Text>
              {replies && <Text className="text-[13px]/[18px] text-text-secondary">{replies}</Text>}
            </View>
          </View>
        ))}
      </Sheet>
    </>
  );
}

function CommentField() {
  const [text, setText] = useState("");
  return (
    <View className="mx-4 mt-2 mb-2 flex-row items-end rounded-[24px] border border-border-field pl-4">
      <TextInput
        accessibilityLabel="Add a comment"
        placeholder="Add a comment"
        placeholderTextColorClassName="accent-text-secondary"
        multiline
        value={text}
        onChangeText={setText}
        className="max-h-32 min-h-12 flex-1 py-3 text-base text-foreground"
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Send" onPress={() => setText("")} className="size-12 items-center justify-center">
        <View className="size-8 items-center justify-center rounded-full bg-bg-active"><Icon name="send" size={16} /></View>
      </Pressable>
    </View>
  );
}

/** A plain page with a line of text at every height, so that something lies behind each part. */
function Report() {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ paddingTop: top + 56, paddingBottom: 160 }} contentContainerClassName="gap-4 px-5">
      <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Q3 revenue review</Text>
      {Array.from({ length: 12 }, (_, index) => <Text key={index} className="text-base text-foreground">Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter, while new business slipped two weeks on average.</Text>)}
    </ScrollView>
  );
}
