import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData } from "@/data";
import { t } from "@/i18n";

/** The first screen of a new installation: it asks for the server's address. `initialAddress` is in the field from the
    start, with the keyboard open. */
export function OpenLibrary({ initialAddress = "" }: { initialAddress?: string }) {
  const { top } = useSafeAreaInsets();
  const { addServer } = useData();
  const [typed, setTyped] = useState(initialAddress);
  const [typing, setTyping] = useState(false);
  const address = typed.trim();
  // Checking the server, its messages and the sign-in come with the next piece.
  const submit = () => { if (address) void addServer(address).catch(() => {}); };
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="px-5 pb-6" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={{ paddingTop: top + (typing ? 24 : 64) }}>
        <View className="mb-5.5 size-14 items-center justify-center rounded-[13px] bg-primary dark:bg-[#27272a]">
          <View className="size-8 rounded-full border-7 border-brand" />
        </View>
        <Text accessibilityRole="header" className="text-[28px]/[34px] font-semibold tracking-[-0.56px] text-foreground">{t("Open your library")}</Text>
        <Text className="mt-2 text-base text-text-secondary">{t("Enter the address you use for Reslope in the browser.")}</Text>
      </View>
      <TextInput
        accessibilityLabel={t("Server address")}
        // The thicker border takes its pixel from the padding. An outline that appears on focus resets the padding on Android.
        className="mt-8 rounded-[14px] border border-border-field bg-card px-3.5 text-[16px] text-foreground focus:border-2 focus:border-ring focus:px-[13px] ios:min-h-12 android:min-h-14 android:rounded-lg android:bg-transparent"
        placeholder="team.example.test"
        placeholderTextColorClassName="accent-muted-foreground"
        cursorColorClassName="accent-ring"
        // On an iPhone this also colors the cursor. Android paints it over the text as it is, so it needs a faint one.
        selectionColorClassName="accent-ring android:accent-accent-subtle"
        selectionHandleColorClassName="accent-ring"
        autoCapitalize="none"
        autoComplete="url"
        autoCorrect={false}
        autoFocus={initialAddress !== ""}
        inputMode="url"
        enterKeyHint="go"
        value={typed}
        onChangeText={setTyped}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onSubmitEditing={submit}
      />
      <Pressable
        accessibilityRole="button"
        android_ripple={{ borderless: false }}
        className="mt-4 min-h-12.5 items-center justify-center overflow-hidden rounded-full bg-primary px-4.5 disabled:opacity-64 ios:active:opacity-80"
        disabled={!address}
        // Without this, Android dims the label a second time.
        needsOffscreenAlphaCompositing
        onPress={submit}
      >
        <Text className="text-base font-medium text-primary-foreground">{t("Continue")}</Text>
      </Pressable>
    </ScrollView>
  );
}
