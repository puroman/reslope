import type { Found } from "@reslope/connections/check";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Problem } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { usePageStart } from "@/parts/header";
import { Notice, type NoticeProps } from "@/parts/notice";
import { SwitchCard } from "@/parts/switch";

interface Props {
  /** In the field from the start, with the keyboard open. */
  initialAddress?: string;
  /** Said about that address from the start, with the keyboard closed. */
  initialProblem?: Problem;
  onFound?: (server: Found) => void;
  /** The server was found and the person is signing in to it. */
  signingIn?: boolean;
  /** The person has a library and adds another one. The page has a header with a title then. */
  adding?: boolean;
  /** The address came with a link from the browser. */
  linked?: string;
  onBrowser?: () => void;
}

/** The first screen of a new installation and the page "Add server": it asks for the server's address, and says at once if the app cannot use it. */
export function OpenLibrary({ initialAddress = "", initialProblem, onFound, signingIn, adding, linked, onBrowser }: Props) {
  const { bottom } = useSafeAreaInsets(), start = usePageStart();
  const { checkServer, allowsHttp, setAllowsHttp } = useData();
  const [typed, setTyped] = useState(initialAddress);
  const [typing, setTyping] = useState(false);
  const [problem, setProblem] = useState(initialProblem);
  const [asking, setAsking] = useState(false);
  /** The question under way. An answer to any other one is dropped. */
  const question = useRef<object>(undefined);
  const notice = problem && words(problem);
  const wrong = notice?.kind === "problem";
  const address = typed.trim();
  const busy = asking || signingIn === true;
  const action = signingIn ? t("Signing in…") : asking ? t("Checking…") : wrong ? t("Try again") : t("Continue");
  const ready = address !== "" && !busy && (problem?.problem !== "insecure" || allowsHttp);

  const drop = useCallback(() => {
    question.current = undefined;
    setAsking(false);
  }, []);
  // Whoever has left this screen wants no answer from it any more.
  useFocusEffect(useCallback(() => drop, [drop]));
  const submit = async () => {
    // A second tap can come before the button is drawn as disabled.
    if (!ready || question.current) return;
    const mine = question.current = {};
    setAsking(true);
    // The answer appears where the keyboard is.
    Keyboard.dismiss();
    const answer = await checkServer(address);
    if (question.current !== mine) return;
    drop();
    if ("found" in answer) {
      setProblem(undefined);
      onFound?.(answer.found);
      return;
    }
    setProblem(answer);
    const { title, text } = words(answer);
    // VoiceOver is still reading the button when a quick answer comes.
    AccessibilityInfo.announceForAccessibilityWithOptions(`${title}. ${text}`, { queue: true });
  };
  return (
    <ScrollView className="flex-1 bg-background" style={{ marginTop: start }} contentInsetAdjustmentBehavior={adding ? "automatic" : "never"} contentContainerClassName="px-5" contentContainerStyle={{ paddingBottom: bottom + 24 }} keyboardShouldPersistTaps="handled"
      // Under a header the field is high enough, and this would push the text above it out of sight.
      automaticallyAdjustKeyboardInsets={!adding}>
      <View style={{ paddingTop: adding ? 8 : typing ? 24 : problem ? 36 : 64 }}>
        {!adding && (
          <>
            <View className="mb-5.5 size-14 items-center justify-center rounded-logo bg-logo">
              <View className="size-8 rounded-full border-7 border-brand" />
            </View>
            <Text accessibilityRole="header" className="mb-2 text-hero font-semibold tracking-hero text-foreground">{t("Open your library")}</Text>
          </>
        )}
        <Text className="text-base text-text-secondary">{linked ? t("The link leads to {address}. Continue only if you know this server.", { address: linked }) : t("Enter the address you use for Reslope in the browser.")}</Text>
      </View>
      <TextInput
        accessibilityLabel={t("Server address")}
        // React Native has no way to mark a field as wrong, so a screen reader hears why.
        accessibilityHint={wrong ? notice.title : undefined}
        // The thicker border takes its pixel from the padding. An outline that appears on focus resets the padding on Android.
        className={`${adding ? "mt-4" : "mt-8"} rounded-field border bg-card px-3.5 text-plain-base text-foreground focus:border-2 focus:px-3.25 ios:min-h-12 android:min-h-14 android:rounded-lg android:bg-transparent ${wrong ? "border-destructive" : "border-border-field focus:border-ring"}`}
        placeholder="team.example.test"
        placeholderTextColorClassName="accent-muted-foreground"
        cursorColorClassName="accent-ring"
        // On an iPhone this also colors the cursor. Android paints it over the text as it is, so it needs a faint one.
        selectionColorClassName="accent-ring android:accent-accent-subtle"
        selectionHandleColorClassName="accent-ring"
        autoCapitalize="none"
        autoComplete="url"
        autoCorrect={false}
        autoFocus={initialAddress !== "" && !initialProblem && !signingIn}
        inputMode="url"
        enterKeyHint="go"
        value={typed}
        onChangeText={text => {
          setTyped(text);
          setProblem(undefined);
          drop();
        }}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onSubmitEditing={submit}
      />
      {notice && <View className="mt-3"><Notice {...notice} /></View>}
      {problem?.problem === "insecure" && (
        <View className="mt-2">
          <SwitchCard
            title={t("Allow unencrypted servers")}
            subtitle={t("For all servers. Change it later in Settings.")}
            on={allowsHttp}
            onChange={on => {
              setAllowsHttp(on);
              // The question under way was asked with the earlier choice.
              drop();
            }}
          />
        </View>
      )}
      <View className="mt-4"><Button label={action} busy={busy} disabled={!ready} onPress={submit} /></View>
      {onBrowser && <Button quiet label={t("Continue in browser")} disabled={busy} onPress={onBrowser} />}
    </ScrollView>
  );
}

/** What a person reads about an address that the app cannot use, and what helps. */
function words({ problem, address }: Problem): NoticeProps {
  switch (problem) {
    case "invalid": return { kind: "problem", icon: "problem", title: t("This isn’t a web address"),
      text: t("Enter it as your browser shows it, for example team.example.test.") };
    case "insecure": return { kind: "warning", icon: "unlocked", title: t("This address isn’t encrypted"),
      text: t("Anyone on the network between this phone and the server can read your pages and your sign-in. Use an https address if the server has one, or allow unencrypted servers.") };
    case "unreachable": return { kind: "problem", icon: "no-answer", title: t("No answer from {address}", { address }),
      text: t("Check the address and your connection. Some servers only answer on a company network or VPN.") };
    case "busy": return { kind: "problem", icon: "problem", title: t("{address} is busy", { address }),
      text: t("It got too many requests. Try again in a minute.") };
    case "moved": return { kind: "problem", icon: "problem", title: t("{address} sends you to another address", { address }),
      text: t("Open it in your browser, then enter the address that the browser shows.") };
    case "other": return { kind: "problem", icon: "problem", title: t("This isn’t a Reslope server"),
      text: t("Something answered, but it isn’t Reslope. If Reslope lives under a path, include it: example.test/reslope.") };
    // The first version with everything in `needs` of `src/connections.ts`.
    case "old": return { kind: "problem", icon: "outdated", title: t("This server runs an older Reslope"),
      text: t("The server has to be on version 0.3.3 or newer. Ask the person who runs it to update it. Until then, use it in your browser.") };
    case "new": return { kind: "problem", icon: "outdated", title: t("This app is too old for this server"),
      text: Platform.OS === "ios" ? t("Update Reslope in the App Store. Until then, use the server in your browser.") : t("Update Reslope in Google Play. Until then, use the server in your browser.") };
    case "off": return { kind: "problem", icon: "problem", title: t("Sign-in isn’t set up on this server"),
      text: t("The app can’t open this library until it is. Ask the person who runs the server to set up sign-in.") };
  }
}
