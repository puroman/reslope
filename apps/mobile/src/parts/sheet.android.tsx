import { BackHandler, Box, ModalBottomSheet, RNHostView, type ModalBottomSheetRef } from "@expo/ui/jetpack-compose";
import { animateContentSize, fillMaxHeight, fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { use, useEffect, useRef, useState, type ComponentRef, type Ref, type RefObject } from "react";
import { Keyboard, PanResponder, Pressable, ScrollView, Text, useWindowDimensions, View, type ScrollViewProps } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { useColors } from "@/theme";
import { useBusy } from "./busy";
import { Behind, isDark } from "./contrast";
import { Host } from "./host";
import { Icon } from "./icon";
import type { IconName } from "./icons";
import { useKeyboardHeight } from "./keyboard";
import { Menu } from "./menu.android";
import type { SheetProps } from "./sheet";
import { waiting } from "./waiting";

/** Material keeps what a sheet holds above the bar at the bottom of the screen. */
const none = { top: 0, right: 0, bottom: 0, left: 0 };

export const SheetScroll = (props: ScrollViewProps & { ref?: Ref<ComponentRef<typeof ScrollView>> }) => <ScrollView className="absolute inset-0" keyboardShouldPersistTaps="handled" nestedScrollEnabled {...props} />;

/** Material's sheet. It is a window of its own that is there only while it is drawn, so it slides away first. */
export function Sheet(props: SheetProps) {
  const { open } = props;
  useBusy(open);
  const [shown, setShown] = useState(open);
  const [wasOpen, setWasOpen] = useState(open);
  const [opening, setOpening] = useState(0);
  const sheet = useRef<ModalBottomSheetRef>(null);
  if (open !== wasOpen) {
    setWasOpen(open);
    // A sheet that has begun to slide away goes on until it is gone, so each opening draws a new one.
    if (open) { setOpening(opening + 1); setShown(true); }
  }
  useEffect(() => {
    if (open || !shown) return;
    let closing = true;
    void Promise.resolve(sheet.current?.hide()).finally(() => { if (closing) setShown(false); });
    return () => { closing = false; };
  }, [open, shown]);
  return shown ? <Shown key={opening} {...props} sheet={sheet} /> : null;
}

function Round({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} android_ripple={{ borderless: true, color: colors["bg-active"] }} className="size-12 items-center justify-center">
      <Icon name={icon} />
    </Pressable>
  );
}

/** Compose's own half state pushes the bottom of the sheet off the screen, and with it the footer. So a resizable sheet
    changes its height instead: by a drag on its top, a tap on the handle or the keyboard. */
function Shown({ sheet, onClose, title, count, button, resizable, scrolls, footer, over, message, scroll, scrolled, testID, children }: SheetProps & { sheet: RefObject<ModalBottomSheetRef | null> }) {
  const colors = useColors();
  const { width, height } = useWindowDimensions();
  const [full, setFull] = useState(resizable === "full");
  // Behind the clock is the page, and the sheet itself once it is as high as the screen.
  const page = use(Behind), behind = full ? undefined : page;
  // On a turned phone the keyboard leaves so little that a row for the title alone would push a field at the top behind it. A screen reader finds the title beside the handle.
  const low = resizable && height < 480 && !over && !button;
  // Then the handle goes as well while someone types, or nothing below the field would show. Back closes the keyboard, and the handle is there again.
  const typing = useKeyboardHeight() > 0 && low;
  useEffect(() => {
    if (!resizable) return;
    const keyboard = Keyboard.addListener("keyboardDidShow", () => setFull(true));
    return () => keyboard.remove();
  }, [resizable]);
  const release = useRef((_: number) => {});
  useEffect(() => {
    release.current = dy => {
      if (dy < -24) setFull(true);
      else if (dy > 24) { if (full) setFull(false); else onClose(); }
    };
  });
  // One for as long as the sheet is there: a new one would lose a drag that is under way.
  // eslint-disable-next-line react-hooks/refs -- The ref is read when a drag ends, not in a render.
  const [drag] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dy }) => Math.abs(dy) > 8,
    onPanResponderRelease: (_, { dy }) => release.current(dy),
  }));
  const top = (
    <View {...(resizable && drag.panHandlers)}>
      {resizable && !typing && (
        <Pressable accessibilityRole="button" accessibilityLabel={full ? t("Make smaller") : t("Make larger")} onPress={() => setFull(!full)} className="h-12 w-16 items-center self-center justify-center">
          <View className="h-1 w-8 rounded-full bg-muted-foreground" />
        </Pressable>
      )}
      {low ? <View accessible accessibilityRole="header" accessibilityLabel={[title, count].filter(Boolean).join(" ")} className="absolute inset-y-0 left-6 right-1/2 mr-8" /> : <View className={`min-h-12 flex-row items-center gap-2 pr-3 ${over ? "pl-2" : "pl-6"}`}>
        {over && <Round icon="back" label={over.back} onPress={over.onBack} />}
        {over?.button && (
          <Pressable accessibilityRole="button" disabled={over.button.busy} onPress={over.button.onPress} android_ripple={{ color: colors["bg-active"] }} className="ml-auto min-h-12 justify-center overflow-hidden rounded-full bg-tone px-5 disabled:opacity-64">
            <Text className="text-base font-medium text-foreground">{over.button.label}</Text>
          </Pressable>
        )}
        {!over && <Text accessibilityRole="header" className="flex-1 text-[22px]/[28px] text-foreground">
          {title}{count !== undefined && <Text className="text-text-secondary">{` ${count}`}</Text>}
        </Text>}
        {!over && (button?.menu ? <Menu icon={button.icon} label={button.label} groups={button.menu} /> : button && <Round {...button} />)}
      </View>}
    </View>
  );
  return (
    <Host style={{ position: "absolute" }}>
      {/* Its window has a clock and buttons of its own. Material makes them light or dark by the first of these colors, which nothing else
          here takes, and our patch the buttons by the second. */}
      <ModalBottomSheet ref={sheet} onDismissRequest={onClose} skipPartiallyExpanded containerColor={colors.sheet} contentColor={behind ? isDark(behind) ? "#ffffff" : "#000000" : colors.foreground} navigationBarContentColor={colors.foreground}
        scrimColor={resizable && "transparent"} showDragHandle={!resizable} sheetGesturesEnabled={!resizable}>
        {/* The sheet's window hears Back, and would close with all that it holds. */}
        <BackHandler enabled={over !== undefined} onBack={() => over?.onBack()} />
        <Box modifiers={[animateContentSize(), fillMaxWidth(), ...(resizable ? [fillMaxHeight(full ? 1 : 0.6)] : [])]}>
          <RNHostView matchContents={resizable ? undefined : { vertical: true }}><Behind value={behind}>
            {resizable ? (
              <View testID={testID} collapsable={false} className="flex-1">
                {top}
                <View className="flex-1">
                  <View {...(over ? waiting : { className: "flex-1" })}>{scrolls ? children : <SheetScroll ref={scroll} {...scrolled}>{children}</SheetScroll>}</View>
                  {over && <View className="absolute inset-0">{over.content}</View>}
                  <SafeAreaInsetsContext.Provider value={none}>{message}</SafeAreaInsetsContext.Provider>
                </View>
                {footer}
              </View>
            ) : (
              // Measured without a limit, long lines would run off the side. Material's sheet is 640 wide at most.
              <View testID={testID} collapsable={false} style={{ width: Math.min(width, 640) }}>
                {top}
                <ScrollView className="grow-0" style={{ maxHeight: height * 0.75 }} nestedScrollEnabled>{children}</ScrollView>
              </View>
            )}
          </Behind></RNHostView>
        </Box>
      </ModalBottomSheet>
    </Host>
  );
}
