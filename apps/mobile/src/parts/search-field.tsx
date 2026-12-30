import { Stack } from "expo-router";
import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { Dimensions, Keyboard } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";

export interface SearchCommands { focus(): void; cancel(): void }
export interface SearchFieldProps {
  ref?: Ref<SearchCommands>;
  /** Where the person searches. */
  name: string;
  /** The person searches now. */
  open: boolean;
  text: string;
  onOpen: () => void;
  onText: (text: string) => void;
  /** The person has pressed the return key. */
  onSend: () => void;
  onClose: () => void;
  /** The page below or above the field while the person searches. */
  children?: ReactNode;
}

type Commands = NonNullable<NonNullable<ComponentProps<typeof Stack.SearchBar>["ref"]>["current"]>;

/** What the field and its space take above the keyboard, or at the bottom of the page. */
const height = 56;

/** The system's own search field at the bottom of the page. It opens and closes by itself, over the keyboard, and hides the header. */
export function SearchField({ ref, name, open, text, onOpen, onText, onSend, onClose, children }: SearchFieldProps) {
  const field = useRef<Commands>(null), insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState(0);
  /** What the system shows in it. */
  const typed = useRef("");
  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus(), cancel: () => { typed.current = ""; field.current?.cancelSearch(); } }), []);
  useEffect(() => {
    // It begins below the screen when it goes.
    const change = Keyboard.addListener("keyboardWillChangeFrame", ({ endCoordinates }) => setKeyboard(Dimensions.get("window").height - endCoordinates.screenY));
    return () => change.remove();
  }, []);
  useEffect(() => {
    if (!open || text === typed.current) return;
    typed.current = text;
    field.current?.setText(text);
    // The word is complete, so the keyboard only lies over the results.
    field.current?.blur();
  }, [open, text]);
  return (
    <>
      <Stack.SearchBar ref={field} placeholder={t("Search {name}", { name })} placement="integrated" autoCapitalize="none" hideWhenScrolling={false} obscureBackground={false}
        onFocus={onOpen}
        onChangeText={({ nativeEvent }) => { typed.current = nativeEvent.text; onText(nativeEvent.text); }}
        onSearchButtonPress={onSend}
        onCancelButtonPress={() => { typed.current = ""; onClose(); }} />
      <Stack.Toolbar><Stack.Toolbar.SearchBarSlot /></Stack.Toolbar>
      <SafeAreaInsetsContext.Provider value={{ ...insets, bottom: Math.max(insets.bottom, keyboard) + height }}>{children}</SafeAreaInsetsContext.Provider>
    </>
  );
}
