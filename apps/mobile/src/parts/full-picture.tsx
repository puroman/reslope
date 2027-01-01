import { useTheme } from "expo-router/react-navigation";
import { useState } from "react";
import { Modal, PixelRatio, Platform, StatusBar, View } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { fixedColor, motion } from "@/theme";
import { Again } from "./again";
import { Picture } from "./picture";
import { Round } from "./round";
import { fit, zoom, type Place, type Point, type Size } from "./zoom";

export interface FullPictureProps {
  address: string;
  /** What it says to a screen reader. */
  label: string;
  /** In its own pixels. */
  size: Size;
  onClose: () => void;
}

/** One picture over the whole screen, also over a sheet. Two fingers make it larger, one moves it, and two taps do both. */
export function FullPicture({ onClose, ...picture }: FullPictureProps) {
  const { top, left, right, bottom } = useSafeAreaInsets(), [room, setRoom] = useState<Size>(), [failed, setFailed] = useState(false), [there, setThere] = useState(false), { dark } = useTheme();
  return (
    <Modal onShow={() => setThere(true)} animationType="fade" supportedOrientations={["portrait", "landscape"]} statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      {/* Its window begins with the clock of the page below, which can be of another color than the background here. An iPhone's keeps that
          one until the app asks for another than before. The app asks for light or dark, so "default" is one, and it follows the mode. */}
      {there && <StatusBar barStyle={Platform.OS === "ios" ? "default" : dark ? "light-content" : "dark-content"} />}
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View collapsable={false} onAccessibilityEscape={onClose} onLayout={({ nativeEvent: { layout: { width, height } } }) => setRoom({ width, height })} className="flex-1 bg-background">
          {failed ? <View className="flex-1 justify-center"><Again text={t("Picture")} onPress={() => setFailed(false)} /></View>
            : room && <Zoomed key={`${room.width} ${room.height}`} {...picture} room={room} bars={room.width > room.height ? 0 : Math.max(top, bottom)} sides={Math.max(left, right)} onError={() => setFailed(true)} />}
          <View className="absolute" style={{ top: top + 8, right: Math.max(16, right) }}><Round icon="close" label={t("Close")} onPress={onClose} /></View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** `bars`: how much of the room lies under the clock, or under the system's buttons if that is more. A picture is in the middle and keeps free of both until it is made larger. On a turned phone it has the whole height, and `sides` stay free for the notch. */
function Zoomed({ address, label, size, room, bars, sides, onError }: Omit<FullPictureProps, "onClose"> & { room: Size; bars: number; sides: number; onError: () => void }) {
  const fitted = fit(size, { width: room.width - 2 * sides, height: room.height - 2 * bars }), density = PixelRatio.get();
  // An iPhone keeps only as many pixels as the place of a picture has. So it is laid out with all of its own and drawn smaller.
  const drawn = Math.max(fitted.width, size.width / density), layout = { width: drawn, height: drawn * size.height / size.width }, most = Math.max(4, drawn / fitted.width);
  const place = useSharedValue<Place>({ scale: 1, x: 0, y: 0 }), start = useSharedValue<Place & { at: Point }>({ scale: 1, x: 0, y: 0, at: { x: 0, y: 0 } });
  const pinch = usePinchGesture({
    onActivate: ({ focalX, focalY }) => { start.set({ ...place.get(), at: { x: focalX - room.width / 2, y: focalY - room.height / 2 } }); },
    // Once one of the two fingers is lifted, the middle between them would jump to the other.
    onUpdate: ({ numberOfPointers, scale, focalX, focalY }) => { if (numberOfPointers > 1) place.set(zoom(start.get(), scale, start.get().at, { x: focalX - room.width / 2, y: focalY - room.height / 2 }, fitted, room, most)); },
  });
  const pan = usePanGesture({
    maxPointers: 1,
    onActivate: () => { start.set({ ...place.get(), at: { x: 0, y: 0 } }); },
    onUpdate: ({ translationX, translationY }) => { place.set(zoom(start.get(), 1, { x: 0, y: 0 }, { x: translationX, y: translationY }, fitted, room, most)); },
  });
  const taps = useTapGesture({
    numberOfTaps: 2,
    // From the first tap to the end of the second. Without it two quick drags count too.
    maxDistance: 30,
    onActivate: ({ x, y }) => {
      const at = { x: x - room.width / 2, y: y - room.height / 2 }, now = place.get();
      place.set(withTiming(zoom(now, now.scale > 1 ? 0 : 2.5, at, at, fitted, room, most), { duration: motion.slow }));
    },
  });
  const look = useAnimatedStyle(() => { const { scale, x, y } = place.get(); return { transform: [{ translateX: x }, { translateY: y }, { scale: scale * fitted.width / drawn }] }; });
  return (
    <GestureDetector gesture={useSimultaneousGestures(pinch, pan, taps)}>
      <View collapsable={false} accessible accessibilityRole="image" accessibilityLabel={label} className="flex-1 items-center justify-center overflow-hidden">
        <Animated.View style={[{ flexShrink: 0 }, layout, look]}><Picture address={address} resizeMethod="none" onError={onError} style={{ width: "100%", height: "100%", backgroundColor: fixedColor("paper") }} /></Animated.View>
      </View>
    </GestureDetector>
  );
}
