import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { BackHandler, Keyboard, Pressable, TextInput, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { Icon } from "./icon";
import type { IconName } from "./icons";
import type { SearchFieldProps } from "./search-field";

const Side = ({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="size-12 items-center justify-center rounded-full active:bg-bg-active">
    <Icon name={icon} size={24} color="foreground" />
  </Pressable>
);

/** Material's search bar in place of the header, which has the button that opens it. The one of Compose does not say what
    the person types and takes no word from the app, so this is a text field with its measures. */
export function SearchField({ name, open, text, onText, onSend, onClose, children }: SearchFieldProps) {
  const insets = useSafeAreaInsets(), typed = useRef(""), field = useRef<ComponentRef<typeof TextInput>>(null), [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    // It lies over the page, and its height does not count what the system has below it.
    const events = [
      Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => setKeyboard(endCoordinates.height)),
      Keyboard.addListener("keyboardDidHide", () => setKeyboard(0)),
    ];
    return () => events.forEach(event => event.remove());
  }, []);
  useFocusEffect(useCallback(() => {
    if (!open) return;
    const { remove } = BackHandler.addEventListener("hardwareBackPress", () => { onClose(); return true; });
    return remove;
  }, [open, onClose]));
  useEffect(() => {
    if (!open) typed.current = "";
    // The word is complete, so the keyboard only lies over the results.
    else if (text !== typed.current) Keyboard.dismiss();
    typed.current = text;
  }, [open, text]);
  const change = (next: string) => { typed.current = next; onText(next); };
  return (
    <>
      {open && <View className="bg-background px-3 pb-1" style={{ paddingTop: insets.top + 4 }}>
        <View className="min-h-14 flex-row items-center rounded-[28px] bg-tone px-1">
          <Side icon="back" label={t("Back")} onPress={onClose} />
          <TextInput ref={field} accessibilityLabel={t("Search")} value={text} onChangeText={change} onSubmitEditing={onSend} autoFocus={!text}
            placeholder={t("Search {name}", { name })} placeholderTextColorClassName="accent-muted-foreground" cursorColorClassName="accent-ring" selectionColorClassName="accent-accent-subtle" selectionHandleColorClassName="accent-ring"
            autoCapitalize="none" autoCorrect={false} returnKeyType="search" numberOfLines={1} className="min-h-14 flex-1 px-1 py-0 text-[16px] text-foreground" />
          {text !== "" && <Side icon="close" label={t("Clear")} onPress={() => { change(""); field.current?.focus(); }} />}
        </View>
      </View>}
      {/* The field has taken the space of the status bar. */}
      <SafeAreaInsetsContext.Provider value={open ? { ...insets, top: 0, bottom: insets.bottom + keyboard } : insets}>{children}</SafeAreaInsetsContext.Provider>
    </>
  );
}
