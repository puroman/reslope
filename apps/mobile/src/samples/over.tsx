import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Floating } from "@/parts/floating";
import { Header } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { Message } from "@/parts/message";
import { Sheet } from "@/parts/sheet";
import { comments, versions } from "./data";
import { useMarker } from "./marker";

// The parts that lie over a page, as the prototype uses them, over plain content. The real screens replace them.
const nothing = () => {};

/** The library's header with the menu of accounts. */
export function Library({ signedIn }: { signedIn?: boolean }) {
  const [account, setAccount] = useState("Team");
  const [message, setMessage] = useState(signedIn ? "Signed in to Team" : undefined);
  const { bottom } = useSafeAreaInsets();
  const choose = (name: string) => () => { setAccount(name); setMessage(`Signed in to ${name}`); };
  return (
    <>
      <Header
        title="Library"
        menu={{ label: account, groups: [
          { items: [
            { title: "Team", subtitle: "alex@example.test", on: account === "Team", onPress: choose("Team") },
            { title: "Studio", subtitle: "alex@studio.test", on: account === "Studio", onPress: choose("Studio") },
          ] },
          { items: [{ title: "Offline", icon: "offline", onPress: nothing }, { title: "Settings", icon: "settings", onPress: nothing }] },
        ] }}
        buttons={[{ icon: "notifications", label: "Notifications", onPress: nothing }]}
      />
      <Report />
      {/* Takes the place of the search field. */}
      <View className="absolute inset-x-4 min-h-12 justify-center rounded-3xl bg-muted px-5" style={{ bottom: bottom + 8 }}>
        <Text className="text-base text-text-secondary">{`Search ${account}`}</Text>
      </View>
      {message && <Message key={message} text={message} above={56} stays={signedIn && message === "Signed in to Team"} onDone={() => setMessage(undefined)} />}
    </>
  );
}

const avatars = ["bg-avatar-4", "bg-avatar-5", "bg-avatar-6", "bg-avatar-3"];

export function Reader({ sheet, dark }: { sheet?: "versions" | "half" | "full"; dark?: boolean }) {
  const [versionsOpen, setVersionsOpen] = useState(sheet === "versions");
  const [commentsOpen, setCommentsOpen] = useState(sheet === "half" || sheet === "full");
  const [version, setVersion] = useState("Version 4");
  const [controls, setControls] = useState(true);
  const page = dark === undefined ? undefined : dark ? "dark" : "light";
  const inSheet = useMarker(sheet === "versions" ? "reader-versions" : sheet === "full" ? "comments-full" : "comments-list");
  return (
    <>
      <Report dark={dark} />
      {controls ? (
        <>
          <Floating at="top" page={page} actions={[{ icon: "back", label: "Back", onPress: () => setControls(false) }]} />
          <Floating at="bottom" page={page} actions={[
            { icon: "comments", label: "Comments, 4 unread", badge: 4, onPress: () => setCommentsOpen(true) },
            { icon: "share", label: "Share", onPress: nothing },
            { icon: "more", label: "More", menu: [{ title: "Your organization can open this", items: [
              { title: "Unpin", icon: "pin-off", onPress: nothing },
              { title: "Remove offline copy", icon: "offline-off", onPress: nothing },
              { title: "Versions", icon: "history", onPress: () => setVersionsOpen(true) },
              { title: "Open in browser", icon: "external", onPress: nothing },
            ] }] },
          ]} />
        </>
      ) : <Floating at="bottom" page={page} actions={[{ icon: "more", label: "Show controls", onPress: () => setControls(true) }]} />}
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
function Report({ dark }: { dark?: boolean }) {
  const { top } = useSafeAreaInsets();
  const ink = dark === undefined ? "text-foreground" : dark ? "text-white" : "text-black";
  return (
    <ScrollView className={dark === undefined ? "flex-1" : dark ? "flex-1 bg-black" : "flex-1 bg-white"} contentContainerStyle={{ paddingTop: top + 56, paddingBottom: 160 }} contentContainerClassName="gap-4 px-5">
      <Text accessibilityRole="header" className={`text-2xl font-semibold ${ink}`}>Q3 revenue review</Text>
      {Array.from({ length: 12 }, (_, index) => <Line key={index} ink={ink}>Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter, while new business slipped two weeks on average.</Line>)}
    </ScrollView>
  );
}

const Line = ({ ink, children }: { ink: string; children: ReactNode }) => <Text className={`text-base ${ink}`}>{children}</Text>;
