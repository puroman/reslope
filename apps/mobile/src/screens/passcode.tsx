import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, Platform, Text, TextInput, View, type LayoutRectangle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Icon } from "@/parts/icon";
import { useKeyboardHeight } from "@/parts/keyboard";
import type { Entered } from "@/passcode-answer";

/** Asks for the passcode of an artifact. The server's refusal names neither the artifact nor who shared it, so this doesn't either. What is typed is only here. */
export function Passcode({ library, slug, onOpen }: { library: Library; slug: string; onOpen: () => void }) {
  const { enterPasscode, isUnlocked } = useData(), { bottom } = useSafeAreaInsets(), keyboard = useKeyboardHeight();
  const [again] = useState(() => isUnlocked(library, slug)), [typed, setTyped] = useState(""), [problem, setProblem] = useState<Exclude<Entered, "open"> | "empty">(), [asking, setAsking] = useState(false);
  const question = useRef<AbortController>(undefined), field = useRef<LayoutRectangle>(undefined), wrong = problem === "empty" || problem === "wrong";
  const words = (problem: "empty" | Exclude<Entered, "open">) => ({
    empty: t("Enter the passcode."), wrong: t("Incorrect passcode"), slow: t("Too many attempts. Try again later."),
    unreachable: t("{name} can’t be reached", { name: library.name }), problem: t("The server cannot answer right now."),
  })[problem];
  const say = (problem: "empty" | Exclude<Entered, "open">) => {
    setProblem(problem);
    AccessibilityInfo.announceForAccessibilityWithOptions(words(problem), { queue: true });
  };
  // Whoever has left this page wants no answer any more.
  useFocusEffect(useCallback(() => () => {
    question.current?.abort();
    question.current = undefined;
    setAsking(false);
  }, []));
  const submit = async () => {
    // A second tap can come before the button is drawn as disabled.
    if (question.current) return;
    Keyboard.dismiss();
    const passcode = typed.trim();
    if (!passcode) return say("empty");
    const { signal } = question.current = new AbortController();
    setProblem(undefined);
    setAsking(true);
    const entered = await enterPasscode(library, slug, passcode, signal);
    if (signal.aborted) return;
    question.current = undefined;
    setAsking(false);
    if (entered === "open") return onOpen();
    if (entered === "wrong") setTyped("");
    say(entered);
  };
  return (
    <View className="flex-1" style={{ paddingBottom: keyboard && keyboard + (Platform.OS === "ios" ? 0 : bottom) }}>
      <Centered icon="locked" title={t("This artifact asks for a passcode")} text={again ? t("Enter the passcode again. The person who shared this artifact can give you the current one.") : t("The person who shared this artifact can give you the passcode.")}
        reveal={keyboard ? "children" : problem && "end"} field={field}>
        <Text className="text-[15px]/[20px] font-medium text-foreground">{t("Passcode")}</Text>
        <TextInput
          accessibilityLabel={t("Passcode")}
          // React Native has no way to mark a field as wrong, so a screen reader hears why.
          accessibilityHint={problem ? words(problem) : t("Capital and small letters are the same.")}
          className={`rounded-[14px] border bg-card px-3.5 text-[16px] text-foreground focus:border-2 focus:px-[13px] ios:min-h-12 android:min-h-14 android:rounded-lg android:bg-transparent ${wrong ? "border-destructive" : "border-border-field focus:border-ring"}`}
          cursorColorClassName="accent-ring"
          selectionColorClassName="accent-ring android:accent-accent-subtle"
          selectionHandleColorClassName="accent-ring"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          spellCheck={false}
          textContentType="none"
          importantForAutofill="no"
          enterKeyHint="go"
          disableFullscreenUI
          maxLength={64}
          editable={!asking}
          onLayout={({ nativeEvent }) => { field.current = nativeEvent.layout; }}
          value={typed}
          onChangeText={text => { setTyped(text); setProblem(undefined); }}
          onSubmitEditing={submit}
        />
        <Text className="text-[15px]/[20px] text-text-secondary">{t("Capital and small letters are the same.")}</Text>
        {problem && <View className="flex-row gap-1.5"><Icon name="problem" size={20} color="destructive" /><Text className="shrink text-[15px]/[20px] text-destructive">{words(problem)}</Text></View>}
        <View className="mt-2"><Button label={asking ? t("Checking…") : t("Open")} busy={asking} onPress={submit} /></View>
      </Centered>
    </View>
  );
}
