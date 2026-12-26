import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, PanResponder, Platform, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import type { Place } from "@/data";
import { Appear } from "./appear";
import { Round, type RoundProps } from "./round";

// Android's gesture for back begins at both sides.
const { size, side } = Platform.OS === "ios" ? { size: 44, side: 16 } : { size: 48, side: 24 };
/** Less than this is a tap. */
const still = 6;

interface HandleProps extends RoundProps {
  place: Place;
  onPlace: (place: Place) => void;
  /** What stays free above and below it. */
  top: number;
  bottom: number;
  /** What else has to stay free now. It makes way for that and keeps its place. */
  taken?: { top: number; bottom: number };
}

const within = (value: number, least: number, most: number) => Math.max(least, Math.min(value, Math.max(least, most)));

/** A round button that the person can drag along both sides of the page, with its tag towards the middle. It goes to the nearer side when they let go. */
export function Handle({ place, onPlace, top, bottom, taken: busy = { top, bottom }, ...round }: HandleProps) {
  const [area, setArea] = useState<{ width: number; height: number }>(), calm = useReducedMotion();
  // The only place that says where it is drawn: with a second one it would be back at its old place for a moment after a drag.
  const [drawn] = useState(() => new Animated.ValueXY());
  /** While a finger holds it, the side that it is nearer to. */
  const [held, setHeld] = useState<Place["side"]>(), at = held ?? place.side;
  const right = area ? area.width - side - size : 0, lowest = area ? area.height - bottom - size : 0, room = Math.max(1, lowest - top);
  const spot = ({ side: at, height }: Place) => ({ x: at === "left" ? side : right, y: within(top + height * room, busy.top, area ? area.height - busy.bottom - size : 0) }), { x, y } = spot(place);
  /** Where the finger took it, which can be on its way to a side, and where a drag has brought it. */
  const taken = useRef({ x: 0, y: 0 }), reached = (dx: number, dy: number) => ({ x: within(taken.current.x + dx, side, right), y: within(taken.current.y + dy, top, lowest) });
  const nearer = (drawnAt: number) => drawnAt < (side + right) / 2 ? "left" : "right";
  const latest = useRef({ move: (_dx: number, _dy: number) => {}, drop: (_dx: number, _dy: number) => {} });
  useEffect(() => {
    latest.current = {
      move(dx, dy) {
        const now = reached(dx, dy);
        drawn.setValue(now);
        setHeld(nearer(now.x));
      },
      drop(dx, dy) {
        const now = reached(dx, dy), next: Place = { side: nearer(now.x), height: (now.y - top) / room };
        onPlace(next);
        setHeld(undefined);
        Animated.timing(drawn, { toValue: spot(next), duration: calm ? 0 : 180, useNativeDriver: false }).start();
      },
    };
  });
  // After a drag the way there is under way already. This is for the first time, and if the page gets another size.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => drawn.setValue({ x, y }), [drawn, right, lowest, top, busy.top, busy.bottom]);
  // One for as long as the button is there: a new one would lose a drag that is under way. It takes the finger from the button, which then is not pressed.
  // eslint-disable-next-line react-hooks/refs -- The ref is read during a drag, not in a render.
  const [drag] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.hypot(dx, dy) > still,
    onPanResponderGrant: () => drawn.stopAnimation(at => { taken.current = at; }),
    onPanResponderMove: (_, { dx, dy }) => latest.current.move(dx, dy),
    onPanResponderRelease: (_, { dx, dy }) => latest.current.drop(dx, dy),
    onPanResponderTerminate: (_, { dx, dy }) => latest.current.drop(dx, dy),
    onPanResponderTerminationRequest: () => false,
  }));
  return (
    <View pointerEvents="box-none" className="absolute inset-0" onLayout={({ nativeEvent: { layout: { width, height } } }) => setArea({ width, height })}>
      {area && (
        // What is drawn there is the button's place. Its tag makes it wider, and that from the side where the button is.
        <Animated.View {...drag.panHandlers} style={{ position: "absolute", top: drawn.y, maxWidth: area.width - 2 * side, ...(at === "left" ? { left: drawn.x } : { right: Animated.subtract(area.width - size, drawn.x) }) }}>
          <Appear><Round {...round} mirrored={at === "left"} /></Appear>
        </Animated.View>
      )}
    </View>
  );
}
