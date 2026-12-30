import { requireNativeView } from "expo";
import { useIsFocused } from "expo-router";
import { useTheme } from "expo-router/react-navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { BackHandler, Platform, StyleSheet, useWindowDimensions, View, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type State = { open: boolean; eventCount: number };
const NativeDrawer = requireNativeView<ViewProps & State & {
  gestureEnabled: boolean; blurRadius: number; blurFalloff: number; tintNear: string; tintFar: string; bottomFade: number;
  onNativeStateChange: (event: NativeSyntheticEvent<State>) => void;
}>("BlurDrawer", "BlurDrawerView");
const Panel = requireNativeView<ViewProps>("BlurDrawer", "BlurDrawerPanelView");
const Footer = requireNativeView<ViewProps>("BlurDrawer", "BlurDrawerFooterView");
export const DrawerCarousel = requireNativeView<ViewProps>("BlurDrawer", "BlurDrawerCarouselView");

type Content = { panel: ReactNode; footer: ReactNode };
const Context = createContext<{ show(): void; close(): void; put(content?: Content): void } | undefined>(undefined);
export const useDrawer = () => useContext(Context);

/** Only the focused library can open the drawer. The reader, in particular, keeps its own gestures. */
export function Drawer({ panel, footer }: Content) {
  const drawer = useDrawer(), focused = useIsFocused();
  useLayoutEffect(() => {
    if (!focused) return;
    drawer?.put({ panel, footer });
    return () => drawer?.put();
  }, [drawer, focused, panel, footer]);
  return null;
}

/** Outside the stack so it also covers the system header, search field and keyboard. The account can change while it is open. */
export function DrawerHost({ children }: { children: ReactNode }) {
  const [content, put] = useState<Content>(), [{ open, eventCount }, set] = useState<State>({ open: false, eventCount: 0 });
  const actions = useMemo(() => ({
    put, show: () => set(last => ({ ...last, open: true })), close: () => set(last => ({ ...last, open: false })),
  }), []);
  const { dark } = useTheme(), { bottom } = useSafeAreaInsets(), { width } = useWindowDimensions();
  const active = !!content;
  const solid = Platform.OS === "android" && Platform.Version < 31;
  useEffect(() => {
    if (!open) return;
    if (!active) return actions.close();
    const back = BackHandler.addEventListener("hardwareBackPress", () => { actions.close(); return true; });
    return () => back.remove();
  }, [open, active, actions]);
  return (
    <Context value={actions}>
      <NativeDrawer style={{ flex: 1 }} gestureEnabled={active} open={open && active} eventCount={eventCount}
        onNativeStateChange={({ nativeEvent }) => set({ open: nativeEvent.open, eventCount: nativeEvent.eventCount })}
        blurRadius={24} blurFalloff={0.3} bottomFade={bottom + 94}
        tintNear={dark ? "#101112d9" : "#dcdedec9"} tintFar={solid ? dark ? "#131415ef" : "#f5f6f6ef" : dark ? "#090a0b87" : "#f9fbfb70"}>
        <View style={StyleSheet.absoluteFill} collapsable={false} aria-hidden={open && active}>{children}</View>
        <Panel style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: width < 360 ? "93%" : "87%" }}>{content?.panel}</Panel>
        <Footer style={StyleSheet.absoluteFill} pointerEvents="box-none">{content?.footer}</Footer>
      </NativeDrawer>
    </Context>
  );
}
