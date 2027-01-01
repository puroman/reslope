import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable, ScrollView, Text, useWindowDimensions, View, type HostInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { interpolate, ReduceMotion, useAnimatedStyle, useDerivedValue, useReducedMotion, useSharedValue, withSpring, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { Place } from "@/data";
import { t } from "@/i18n";
import { motion, seen, spaceStep, useColors } from "@/theme";
import { Appear } from "./appear";
import { clear, fit, gap, pad, seenWords, shape, within, type Area, type Box } from "./group-shape";
import type { IconName } from "./icons";
import type { MenuItem } from "./menu";
import type { MessageProps } from "./message";
import { useMessageEnd } from "./message-end";
import { Round } from "./round";
import { Surface, SurfaceIcon, useInk, type PageBehind } from "./surface";

/** One surface with four shapes: the button "…", the row of buttons, the row with its menu, and the row while the person chooses a place in the page: "×" and the other thing that they can do. */
export type GroupState = "rest" | "open" | "more" | "pick";

export interface GroupButton {
  icon: IconName;
  /** What it says to a screen reader, with the number on the badge. */
  label: string;
  /** It is there, but not now. The label says why. */
  disabled?: boolean;
  onPress: () => void;
}

/** A few words that belong to the group in each of its shapes. With a `label` they are a button. */
export interface GroupTag { text: string; label?: string; onPress?: () => void; action?: MessageProps["action"] & { about?: string } }
/** Short news. `more` can change while they are told. */
export type GroupNews = MessageProps & { key: string | number; more?: string };

interface Size { width: number; height: number }

interface Props {
  state: GroupState;
  onState: (state: GroupState) => void;
  /** From the "…" outwards. */
  buttons: GroupButton[];
  /** On the outermost button, or on "…" at rest, which says it too. */
  badge?: string;
  /** What "…" says at rest. */
  label: string;
  menu: { title?: string; items: MenuItem[] };
  tag?: GroupTag;
  /** What the person is asked to tap, and what they can do instead. */
  pick: { text: string; label: string; onPress: () => void };
  /** Short news, in the place of the tag until they are over. A new one has a new key. */
  news?: GroupNews;
  /** To the library. It comes with every shape but the first, and stands alone. */
  onBack: () => void;
  place: Place;
  onPlace: (place: Place) => void;
  /** Where on the page's screen the group is, or goes now, and then the way back if it is there. */
  onBoxes?: (boxes: Box[]) => void;
  /** What stays free above, at both sides and below, and now also for the keyboard, and how much of this height a sheet takes. */
  top: number;
  left: number;
  right: number;
  bottom: number;
  taken: number;
  covered?: (height: number) => number;
  /** What the page is like behind it, and at the top. */
  page?: PageBehind;
  corner?: PageBehind;
}

// Android's gesture for back begins at both sides.
const { size, side } = Platform.OS === "ios" ? { size: 44, side: 16 } : { size: 48, side: 24 };
/** It settles after about a third of a second, and goes on with its speed if it has to turn round. */
const hidden = { "aria-hidden": true, pointerEvents: "none" } as const;

/** A value that follows its target on the thread that draws. */
function useSpring(to: number, still: boolean) {
  const value = useSharedValue(to);
  useEffect(() => { value.set(still ? to : withSpring(to, motion.spring)); }, [value, to, still]);
  return value;
}

/** What is only there for a part of the way. */
function Part({ from, to, way, shown, children, style }: { from: number; to: number; way: SharedValue<number>; shown: boolean; children: ReactNode; style?: object }) {
  const seen = useAnimatedStyle(() => ({ opacity: interpolate(way.get(), [from, to], [0, 1], "clamp") }));
  return <Animated.View {...(shown ? { pointerEvents: "box-none" } : hidden)} style={[style, seen]}>{children}</Animated.View>;
}

/** The controls of an artifact, which the person can drag along both sides of the page. The page around it is a `GestureHandlerRootView`. */
export function ReaderGroup(props: Props) {
  const [screen, setScreen] = useState<Size>();
  return (
    <View pointerEvents="box-none" className="absolute inset-0" onLayout={({ nativeEvent: { layout } }) => setScreen({ width: layout.width, height: layout.height })}>
      {/* Not before the page is measured: it would begin at the place for a page without a size, and move from there. */}
      {screen && <Group {...props} screen={screen} />}
    </View>
  );
}

function Group({ screen: { width, height }, state, onState, buttons, badge, label, menu, tag, pick, news: latest, onBack, place, onPlace, onBoxes, top: above, left, right: beyond, bottom, taken, covered, page, corner: behind }: Props & { screen: Size }) {
  const [words, setWords] = useState({ width: 0, height: 0 }), [pill, setPill] = useState(0), [list, setList] = useState(0), [drops, setDrops] = useState(0), { fontScale } = useWindowDimensions();
  const still = useReducedMotion(), colors = useColors(), picks = state === "pick", more = state === "more", open = more || state === "open", out = open || picks, right = place.side === "left";
  /** They are told once the person has tapped. */
  const news: GroupNews | undefined = picks ? { text: pick.text, key: "pick", stays: true, onDone() {} } : latest, said = news ?? tag;
  // Turned, an iPhone has no clock, and there is no height for anything below the way back.
  const turned = width > height, top = turned ? Math.max(above, 16) : above;
  const area: Area = { left: Math.max(side, left + 4), top, right: width - Math.max(side, beyond + 4), bottom: height - bottom }, free = { ...area, bottom: height - Math.max(bottom, taken, covered ? covered(height) + 12 : 0) };
  const resting = { x: right ? area.left : area.right - size, y: within(top + place.height * Math.max(1, area.bottom - size - top), top, free.bottom - size) }, down = resting.y + size / 2 < (free.top + free.bottom) / 2;
  const menuWidth = Math.min(274 * Math.min(fontScale, 1.4), area.right - area.left), line = said ? Math.max(40, words.height + 12) : 0, /* Below the way back, or turned beside it. */ longest = Math.max(size, free.bottom - free.top - (turned ? size : 2 * size + 3 * pad) - line);
  const { length } = buttons, parts = { size, row: picks ? size + gap + pill : (length + 2) * (size + gap) - gap, tag: said && words.width ? words : undefined, menu: { width: picks ? 0 : menuWidth, height: Math.min(list, longest) } };
  const target = shape({ open: Number(out), more: Number(more), right: Number(right), down: Number(down) }, parts);
  const at = fit(resting, target.surface, free, out ? pad : 0), corner = out ? clear(at, target, area, size) : at;

  const boxX = corner.x + target.surface.x, boxY = corner.y + target.surface.y, boxWidth = target.surface.width, boxHeight = target.surface.height, stands = useEffectEvent((boxes: Box[]) => onBoxes?.(boxes));
  useEffect(() => stands([{ x: boxX, y: boxY, width: boxWidth, height: boxHeight }, ...out ? [{ x: area.left, y: top, width: size, height: size }] : []]), [boxX, boxY, boxWidth, boxHeight, out, area.left, top]);

  const x = useSharedValue(corner.x), y = useSharedValue(corner.y), held = useSharedValue(false), taking = useSharedValue({ x: 0, y: 0 }), wanted = useSharedValue({ x: 0, y: 0 }), fade = useSharedValue(1);
  /** `row`: its buttons come, which are not there while the person chooses. */
  const way = { open: useSpring(Number(out), still), row: useSpring(Number(open), still), pick: useSpring(Number(picks), still), more: useSpring(Number(more), still), right: useSpring(Number(right), still), down: useSpring(Number(down), still) };
  const tagWidth = useSpring(parts.tag?.width ?? 0, still), tagHeight = useSpring(parts.tag?.height ?? 0, still), menuHeight = useSpring(parts.menu.height, still), rowWidth = useSpring(parts.row, still), shows = parts.tag !== undefined;
  // After a drag too, which has left it anywhere.
  useEffect(() => {
    if (held.get()) return;
    x.set(still ? corner.x : withSpring(corner.x, motion.spring));
    y.set(still ? corner.y : withSpring(corner.y, motion.spring));
  }, [x, y, held, corner.x, corner.y, still, drops]);
  const first = useRef(state);
  useEffect(() => {
    if (first.current === state) return;
    first.current = state;
    if (!still) return;
    fade.set(0);
    fade.set(withTiming(1, { duration: motion.fast, reduceMotion: ReduceMotion.Never }));
  }, [state, still, fade]);

  const drawn = useDerivedValue(() => shape({ open: way.open.get(), more: way.more.get(), right: way.right.get(), down: way.down.get() },
    { size, row: rowWidth.get(), tag: shows || tagWidth.get() > 1 ? { width: tagWidth.get(), height: tagHeight.get() } : undefined, menu: { width: parts.menu.width, height: menuHeight.get() } }));
  const box = useAnimatedStyle(() => { const { surface } = drawn.get(); return { width: surface.width, height: surface.height, transform: [{ translateX: x.get() + surface.x }, { translateY: y.get() + surface.y }] }; });
  const faded = useAnimatedStyle(() => ({ opacity: fade.get() }));
  const wordsWidth = parts.tag?.width ?? 0;
  const tagPlace = useAnimatedStyle(() => ({ opacity: shows ? drawn.get().seen * seenWords(wordsWidth, tagWidth.get()) : 0, transform: [{ translateX: drawn.get().tag.x }, { translateY: drawn.get().tag.y }] }));
  const menuPlace = useAnimatedStyle(() => ({ opacity: drawn.get().seen * drawn.get().menu.opacity, width: drawn.get().menu.width, transform: [{ translateX: drawn.get().menu.x }, { translateY: drawn.get().menu.y }] }));
  const pillPlace = useAnimatedStyle(() => { const { surface, button, seen } = drawn.get(); return { opacity: seen, transform: [{ translateX: pad + way.right.get() * (surface.width - 2 * pad - pill) }, { translateY: button.y }] }; });
  const badgePlace = useAnimatedStyle(() => { const { button, step } = drawn.get(), p = way.row.get(); return { transform: [{ translateX: button.x + step * (length + 1) * p + size - 14 - 5 * p }, { translateY: button.y - 5 * (1 - p) }] }; });
  const flipped = useAnimatedStyle(() => ({ transform: [{ rotate: `${180 * way.down.get()}deg` }] })), marked = useAnimatedStyle(() => ({ opacity: way.open.get() }));

  /** Where the finger wanted it counts, also if the way back was there. */
  const drop = (cornerX: number, cornerY: number) => {
    const middle = cornerX + target.surface.x + target.surface.width / 2;
    onPlace({ side: middle < (area.left + area.right) / 2 ? "left" : "right", height: within((cornerY - top) / Math.max(1, area.bottom - size - top), 0, 1) });
    setDrops(drops + 1);
  };
  /** By the place on the screen: a quick finger is far away before it counts as a drag, and its way is counted from there. */
  const follow = ({ absoluteX, absoluteY }: { absoluteX: number; absoluteY: number }) => {
    "worklet";
    const to = fit({ x: taking.get().x + absoluteX, y: taking.get().y + absoluteY }, target.surface, free, out ? pad : 0), next = out ? clear(to, target, area, size) : to;
    wanted.set(to);
    x.set(next.x);
    y.set(next.y);
  };
  const drag = usePanGesture({
    minDistance: 6,
    maxPointers: 1,
    // A menu that is too long for the screen scrolls.
    enabled: !more || list <= longest,
    onBegin: ({ absoluteX, absoluteY }) => { taking.set({ x: x.get() - absoluteX, y: y.get() - absoluteY }); },
    onActivate: event => { held.set(true); follow(event); },
    onUpdate: follow,
    // Further on than the last movement, which is all that the end of a drag tells on an iPhone.
    onTouchesUp: ({ changedTouches: [finger] }) => { if (finger && held.get()) follow(finger); },
    onFinalize: () => {
      if (!held.get()) return;
      held.set(false);
      scheduleOnRN(drop, wanted.get().x, wanted.get().y);
    },
  });

  // What the person has pressed is gone then.
  const toggle = useRef<HostInstance>(null), was = useRef(out);
  useEffect(() => {
    if (was.current && !out && toggle.current) AccessibilityInfo.sendAccessibilityEvent(toggle.current, "focus");
    was.current = out;
  }, [out]);
  const [since, setSince] = useState(0), go = (next: GroupState) => { if (!open) setSince(Date.now()); onState(next); };
  const entries = useRef<{ y: number; height: number }[]>([]);
  /** For a finger that comes while the group moves: what is going to be there counts, not what passes. A long menu can be scrolled, so there it only keeps the touch. */
  const early = (x: number, y: number) => {
    const { button, step, menu: { y: from } } = target, at = Math.round((x - button.x - size / 2) / step);
    const inRow = y >= button.y && y < button.y + size;
    if (picks) {
      if (inRow && at === 0) go("rest");
      else if (inRow && (right ? x >= target.surface.width - pad - pill : x < pad + pill)) pick.onPress();
    } else if (inRow) [{ onPress: () => go("rest") }, { onPress: () => go(more ? "open" : "more") }, ...buttons].find((each: Partial<GroupButton>, index) => index === at && !each.disabled)?.onPress?.();
    else if (list <= longest) menu.items.find((item, index) => { const entry = entries.current[index]; return !item.disabled && entry && y - from >= entry.y && y - from < entry.y + entry.height; })?.onPress();
  };
  const moving = useAnimatedStyle(() => ({ height: Math.abs(way.open.get() - 1) + Math.abs(way.more.get() - Number(more)) > 0.03 || Math.abs(x.get() - corner.x) + Math.abs(y.get() - corner.y) > 2 ? target.surface.height : 0 }));
  const ink = useInk(page), icon = (name: IconName) => <SurfaceIcon icon={name} page={page} size={size} />, press = `${ink}1f`;
  return (
    <>
      {/* It can appear where the person has just tapped twice. */}
      {out && <Appear style={{ position: "absolute", top, left: area.left }}><Round icon="back" label={t("Back")} onPress={() => { if (Date.now() - since > 350) onBack(); }} page={behind} /></Appear>}
      {/* The finger is heard inside of what moves: Android gives a view no touches and no place where it lies outside of the one around it. */}
      <Animated.View style={[{ position: "absolute", top: 0, left: 0 }, box]}>
        <GestureDetector gesture={drag}>
          <View collapsable={false} style={{ width: "100%", height: "100%" }}>
            <Surface page={page} />
            <View pointerEvents="box-none" className="absolute inset-0 overflow-hidden" style={{ borderRadius: size / 2 + pad }}>
              <Animated.View pointerEvents="box-none" style={[{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }, faded]}>
                {/* "…" becomes "×" before the "…" of the row comes, and again after that has gone. So there is only one of them. */}
                <Spot at={0} drawn={drawn}>
                  <Push ref={toggle} label={picks ? t("Cancel") : open ? t("Hide controls") : label} expanded={picks ? undefined : open} press={press} onPress={() => go(out ? "rest" : "open")}>
                    <Animated.View style={[{ position: "absolute", width: size - 6, height: size - 6, left: 3, top: 3, borderRadius: size, backgroundColor: `${ink}14` }, marked]} />
                    <Part from={0.33} to={0} way={way.open} shown={false}>{icon("more")}</Part>
                    <Part from={0} to={0.33} way={way.open} shown={false} style={{ position: "absolute" }}>{icon("close")}</Part>
                  </Push>
                </Spot>
                <Spot at={1} drawn={drawn}>
                  <Part from={0.33} to={1} way={way.row} shown={open}>
                    <Push label={more ? t("Close the menu") : t("More")} expanded={more} press={press} onPress={() => go(more ? "open" : "more")}>
                      <Part from={0.5} to={0} way={way.more} shown={false}>{icon("more")}</Part>
                      <Part from={0.5} to={1} way={way.more} shown={false} style={{ position: "absolute" }}><Animated.View style={flipped}>{icon("open")}</Animated.View></Part>
                    </Push>
                  </Part>
                </Spot>
                {buttons.map((button, index) => <Spot key={button.icon} at={index + 2} drawn={drawn}><Part from={0.33} to={1} way={way.row} shown={open}><Push {...button} press={press}>{icon(button.icon)}</Push></Part></Spot>)}
                <Animated.View pointerEvents="box-none" style={[{ position: "absolute", top: 0, left: 0 }, pillPlace]}>
                  <Part from={0.33} to={1} way={way.pick} shown={picks}>
                    <Pressable accessibilityRole="button" onPress={pick.onPress} onLayout={({ nativeEvent: { layout } }) => setPill(Math.ceil(layout.width))} className="justify-center rounded-full px-4 active:opacity-60" style={{ height: size, backgroundColor: `${ink}14` }}>
                      <Text numberOfLines={1} maxFontSizeMultiplier={most} className={`${text} font-semibold`} style={{ color: ink }}>{pick.label}</Text>
                    </Pressable>
                  </Part>
                </Animated.View>
                {said && (
                  <Animated.View pointerEvents="box-none" style={[{ position: "absolute", top: 0, left: 0 }, tagPlace]}>
                    {/* As wide as the words want to be, up to what the screen has beside the button, or for the line of their own that they have from the start. */}
                    <View pointerEvents="box-none" style={{ width: area.right - area.left - (picks ? 28 : size + 28) }} className="flex-row">
                      <View onLayout={({ nativeEvent: { layout } }) => setWords({ width: Math.ceil(layout.width), height: Math.ceil(layout.height) })} className="shrink flex-row items-center gap-3.5">
                        {news ? <News {...news} key={news.key} ink={ink} /> : <Words {...tag!} ink={ink} way={way.open} />}
                      </View>
                    </View>
                  </Animated.View>
                )}
                <Animated.View style={[{ position: "absolute", top: 0, left: 0, height: parts.menu.height }, menuPlace]}>
                  <Part from={0.2} to={1} way={way.more} shown={more} style={{ flex: 1 }}>
                    <ScrollView scrollEnabled={list > longest} onContentSizeChange={(_, next) => setList(Math.ceil(next))} alwaysBounceVertical={false} contentContainerStyle={{ paddingHorizontal: spaceStep(1.5), paddingVertical: spaceStep(1) }}>
                      {menu.title && <View accessible className="flex-row items-center gap-2 px-3 pt-2 pb-1.5"><View style={{ opacity: seen.quiet }}><SurfaceIcon icon="people" page={page} size={20} /></View><Text className="shrink text-xs" style={{ color: ink, opacity: seen.quiet }}>{menu.title}</Text></View>}
                      {menu.items.map((item, index) => <Entry key={item.id ?? item.title} {...item} onPlace={place => { entries.current[index] = place; }} ink={ink} press={press} page={page} />)}
                    </ScrollView>
                    <View className="absolute inset-x-3.5 h-px" style={{ [down ? "top" : "bottom"]: 0, backgroundColor: press }} />
                  </Part>
                </Animated.View>
              </Animated.View>
            </View>
            {badge && !picks && (
              <Animated.View {...hidden} style={[{ position: "absolute", top: 0, left: 0 }, badgePlace]}>
                <Text allowFontScaling={false} className="min-w-4.5 rounded-full px-1 text-center text-2xs/4.5 font-semibold" style={{ backgroundColor: colors["avatar-2"], color: colors["on-avatar"] }}>{badge}</Text>
              </Animated.View>
            )}
          </View>
        </GestureDetector>
      </Animated.View>
      {/* Over the group while it moves, as large as it is going to be: the page behind would get the touch and put it away. By the place on the screen: Android counts the other one from what lies there when the finger is lifted. */}
      {out && (
        <Animated.View style={[{ position: "absolute", left: corner.x + target.surface.x, top: corner.y + target.surface.y, width: target.surface.width }, moving]}>
          <Pressable testID="early" accessible={false} aria-hidden style={{ flex: 1 }} onPress={({ nativeEvent: { pageX, pageY } }) => early(pageX - corner.x - target.surface.x, pageY - corner.y - target.surface.y)} />
        </Animated.View>
      )}
    </>
  );
}

/** The place of a button in the row, counted from the one that stays. That one is above all that passes it: a quick second tap is for it. */
function Spot({ at, drawn, children }: { at: number; drawn: SharedValue<ReturnType<typeof shape>>; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({ opacity: at ? drawn.get().seen : 1, transform: [{ translateX: drawn.get().button.x + drawn.get().step * at }, { translateY: drawn.get().button.y }] }));
  return <Animated.View pointerEvents="box-none" style={[{ position: "absolute", top: 0, left: 0, zIndex: at ? 0 : 1 }, style]}>{children}</Animated.View>;
}

function Push({ ref, label, disabled, expanded, press, onPress, children }: Pick<GroupButton, "label" | "disabled" | "onPress"> & { ref?: React.Ref<HostInstance>; expanded?: boolean; press: string; children: ReactNode }) {
  return (
    <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded, disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({ width: size, height: size, borderRadius: size, opacity: disabled ? seen.disabled : 1, backgroundColor: pressed ? press : "transparent" })}>{children}</Pressable>
  );
}

function Entry({ title, subtitle, icon, disabled, onPress, onPlace, ink, press, page }: MenuItem & { onPlace: (place: { y: number; height: number }) => void; ink: string; press: string; page?: PageBehind }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} onLayout={({ nativeEvent }) => onPlace(nativeEvent.layout)} className="flex-row items-center gap-2 rounded-group pr-3"
      style={({ pressed }) => ({ minHeight: size, opacity: disabled ? seen.disabled : 1, backgroundColor: pressed ? press : "transparent" })}>
      {icon && <SurfaceIcon icon={icon} page={page} size={size} />}
      <View className="shrink py-1.5"><Text className="text-base" style={{ color: ink }}>{title}</Text>{subtitle && <Text className="text-xs" style={{ color: ink, opacity: seen.quiet }}>{subtitle}</Text>}</View>
    </Pressable>
  );
}

// They lie over the page, so they do not grow without an end.
const text = "text-md", most = 2;

function Words({ text: words, label, onPress, action, ink, way }: GroupTag & { ink: string; /** The action comes with the row: before that the button is in its place. */ way?: SharedValue<number> }) {
  const drawn = <Text numberOfLines={4} maxFontSizeMultiplier={most} className={`${text} shrink font-medium`} style={{ color: ink }}>{words}</Text>;
  const button = action && <Pressable accessibilityRole="button" accessibilityLabel={action.about} onPress={action.onPress} hitSlop={12} className="active:opacity-60"><Text maxFontSizeMultiplier={most} className={`${text} font-semibold underline`} style={{ color: ink }}>{action.label}</Text></Pressable>;
  return (
    <>
      {onPress ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={12} className="shrink active:opacity-60">{drawn}</Pressable> : <View accessible className="shrink">{drawn}</View>}
      {way && button ? <Part from={0.33} to={1} way={way} shown>{button}</Part> : button}
    </>
  );
}

function News({ ink, more, ...news }: Omit<GroupNews, "key"> & { ink: string }) {
  const end = useMessageEnd(news), { text: words, action } = news;
  return <Words text={more ? `${words} ${more}` : words} action={action && { ...action, onPress: () => end(action.onPress) }} ink={ink} />;
}
