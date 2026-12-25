import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { FadeIn, FadeOut, Keyframe, ReduceMotion, useReducedMotion } from "react-native-reanimated";

const small = { opacity: 0, transform: [{ scale: 0.8 }] }, whole = { opacity: 1, transform: [{ scale: 1 }] };
const [comes, goes] = [[small, whole], [whole, small]].map(([from, to]) => new Keyframe({ from: from!, to: to! }).duration(180));
// Without "never" nothing would be left of these with "Reduce Motion", and they are for that.
const [fadesIn, fadesOut] = [FadeIn, FadeOut].map(fade => fade.duration(180).reduceMotion(ReduceMotion.Never));

/** Something that floats over a page comes and goes with this: it grows a little, or only fades with "Reduce Motion". */
export function Appear({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const still = useReducedMotion();
  return <Animated.View entering={still ? fadesIn : comes} exiting={still ? fadesOut : goes} pointerEvents="box-none" style={style}>{children}</Animated.View>;
}
