import type { CommentMarker } from "@reslope/ui/comments/core/preview";
import { allPins, draftPin, type Pin, type PlacedDraft } from "@reslope/ui/comments/core/overview";
import { PIN, pinSpots, type PinSpot } from "@reslope/ui/comments/core/pins";
import { carries } from "@reslope/ui/comments/core/placement";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { AppState, BackHandler, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { inRoom, type Places } from "@/page-comments";
import { Appear } from "@/parts/appear";
import type { Box } from "@/parts/group-shape";
import { Icon } from "@/parts/icon";
import { Initial, oneLine } from "@/screens/comment-parts";
import type { createComments } from "@/screens/comments";

type Discussions = ReturnType<typeof createComments>;

const never = () => () => {};
function hearApp(listener: () => void) {
  const { remove } = AppState.addEventListener("change", listener);
  return remove;
}
const inFront = () => AppState.currentState === "active";

/** What has a pin on the page: the open discussions at a place, and what the person has begun to write at one. Nothing while it is not `on`, the app is not in front, the
    person may not read the comments, or the server does not say where they are. `listed`: the lists are followed too, and know first what is new. */
export function usePins(comments: Discussions, on: boolean, listed: boolean): { pins?: Pin[]; /** The thread that is open. */ selected?: string } {
  const { canRead, open } = useSyncExternalStore(comments.subscribe, comments.now), front = useSyncExternalStore(hearApp, inFront), shown = on && canRead === true && front;
  const list = useSyncExternalStore(open?.subscribe ?? never, () => open?.getState()), overview = useSyncExternalStore(comments.pins.subscribe, comments.pins.getState);
  // As text, so that the same ones are the same.
  const begun = useSyncExternalStore(comments.subscribe, () => shown ? JSON.stringify(comments.placed()) : "[]");
  useEffect(() => shown ? comments.pins.watch() : undefined, [comments, shown]);
  if (!shown || !overview) return {};
  const ended = new Set([...list?.gone ?? [], ...list?.undo ? [list.undo.thread.id] : []]);
  // In another version a place without its words could be anything.
  const pins = [...(JSON.parse(begun) as PlacedDraft[]).map(draftPin), ...allPins(listed && list ? list.rows : [], overview, ended).filter(({ anchor, versionId }) => anchor.kind !== "document" && (versionId === comments.version || carries(anchor)))];
  return { pins: pins.length ? pins : undefined, selected: listed ? list?.selected?.thread.id : undefined };
}

/** All that the page's side of the pins needs of them. */
export const marksOf = (pins?: Pin[]): CommentMarker[] | undefined => pins?.map(({ id, anchor }) => ({ threadId: id, anchor }));

const nameOf = ({ draft, root }: Pin) => draft ? t("Draft") : root?.authorDisplayName || t("Participant");
const wordsOf = ({ draft, root }: Pin) => oneLine((draft ? draft.body : root?.content.state === "visible" ? root.content.body : t("Comment deleted")).slice(0, 300));
const Face = ({ pin: { draft, root }, name }: { pin: Pin; name: string }) => draft ? <Icon name="edit" size={16} color="avatar-2" /> : <Initial small id={root?.authorUserId} name={name} />;

/** Their distance from the controls. */
const clear = 8;
/** The spots without those that would be under a control. Beside "…" a pin steps to the side, and at the open row and the way back above or below it. What the open menu covers, and
    what finds no free place, is not drawn. Two that meet share one pin. `top`: what an iPhone has above that for its clock and battery. */
export function clearOf(boxes: readonly Box[], how: "rest" | "open" | "more", spots: readonly PinSpot[], room: { width: number; height: number }, top = 0): PinSpot[] {
  const under = (x: number, y: number) => boxes.findIndex(box => x < box.x + box.width + clear && x + PIN > box.x - clear && y < box.y + box.height + clear && y + PIN > box.y - clear);
  const inside = (x: number, y: number) => x >= 0 && y >= top && x + PIN <= room.width && y + PIN <= room.height, free: PinSpot[] = [];
  for (const { x, y: line, ids } of spots) {
    const y = Math.max(line, top), at = under(x, y), box = boxes[at], sides = !box ? [[x, y] as const] : at === 0 && how === "more" ? []
      : at === 0 && how === "rest" ? [[box.x - clear - PIN, y] as const, [box.x + box.width + clear, y] as const]
        : [[x, box.y - clear - PIN] as const, [x, box.y + box.height + clear] as const].sort((one, two) => Math.abs(one[1] - y) - Math.abs(two[1] - y));
    const to = sides.find(side => inside(...side) && under(...side) < 0);
    if (!to) continue;
    const near = free.find(spot => Math.hypot(spot.x - to[0], spot.y - to[1]) < PIN);
    if (near) near.ids.push(...ids); else free.push({ x: to[0], y: to[1], ids: [...ids] });
  }
  return free;
}

interface PagePinsProps {
  pins: Pin[];
  /** Where they are in the web view. Nothing while the page moves. */
  places?: Places;
  /** Where the web view is on the screen. */
  frame: Box;
  /** The controls on the screen, and their shape. */
  boxes: readonly Box[];
  how: Parameters<typeof clearOf>[1];
  /** The thread that is open. */
  selected?: string;
  unread: Discussions["unread"];
  /** Those that share the pin, and where on the screen it is. */
  onChoose: (pins: Pin[], at: { x: number; y: number }) => void;
}

/** Over the page, while it lies still. They come and go as the way back does. The page keeps its own colors in both themes, and so do its pins. */
export function PagePins({ pins, places, frame, boxes, how, selected, unread, onChoose }: PagePinsProps) {
  const { messages } = useSyncExternalStore(unread.subscribe, unread.getState), { top: above } = useSafeAreaInsets();
  const known = new Map(pins.map(pin => [pin.id, pin])), news = new Set(messages.map(({ threadId }) => threadId));
  // Android's web view begins below the clock.
  const top = Platform.OS === "ios" ? above : 0;
  const there = places ? inRoom(places, frame, top).filter(({ threadId }) => known.has(threadId)) : [], open = there.find(({ threadId, seen }) => seen && threadId === selected);
  const spots = clearOf(boxes.map(box => ({ ...box, x: box.x - frame.x, y: box.y - frame.y })), how, pinSpots(there, frame), frame, top);
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: frame.x, top: frame.y, width: frame.width, height: frame.height, overflow: "hidden" }}>
      {open && spots.length > 0 && <View pointerEvents="none" style={{ position: "absolute", left: open.x, top: open.y, width: open.width, height: open.height }} className="rounded-t-[4px] border-b-2 border-avatar-2 bg-brand/25" />}
      {spots.map(({ x, y, ids }) => {
        const here = ids.map(id => known.get(id)!), [pin] = here as [Pin], name = nameOf(pin), many = here.length > 1, fresh = ids.some(id => news.has(id)), isOpen = ids.includes(selected ?? "");
        const label = many ? t("{count} comments here", { count: here.length }) : `${pin.draft ? t("Unsent comment") : t("Comment by {name}", { name })}: ${wordsOf(pin)}`;
        return (
          <Appear key={pin.id} style={{ position: "absolute", left: x, top: y, width: PIN, height: PIN }}>
            <Pressable accessibilityRole="button" accessibilityLabel={fresh ? `${label}, ${t("Unread")}` : label} hitSlop={8} onPress={() => onChoose(here, { x: frame.x + x, y: frame.y + y })}
              className={`size-7 items-center justify-center rounded-full bg-white shadow-sm ${pin.draft ? "border-2 border-dashed border-avatar-2" : `rounded-bl-[4px] ${isOpen ? "border-2 border-avatar-2" : ""}`}`}>
              <Face pin={pin} name={name} />
              {many && <View className="absolute -right-1.5 -bottom-1.5 h-4 min-w-4 items-center justify-center rounded-full border border-white bg-avatar-2 px-1"><Text allowFontScaling={false} className="text-[10px]/[13px] font-medium text-on-avatar">{here.length}</Text></View>}
              {fresh && <View className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-white bg-brand" />}
            </Pressable>
          </Appear>
        );
      })}
    </View>
  );
}

/** Where the list at a shared pin begins, and how high it may be: at the pin where it fits, else as far up and to the left as it needs. `list`: the height of all its entries. */
export function listAt({ x, y }: { x: number; y: number }, list: number, screen: { width: number; height: number; top: number; right: number; bottom: number }) {
  const width = 264, end = screen.height - screen.bottom - 8, maxHeight = Math.min(224, end - screen.top);
  return { left: Math.min(x, screen.width - screen.right - 12 - width), top: Math.max(screen.top, Math.min(y, end - Math.min(list, maxHeight))), width, maxHeight };
}

/** Whose comments share a pin, at it. A tap on anything else closes it. */
export function Shared({ pins, at, right, onChoose, onClose }: { pins: Pin[]; at: { x: number; y: number }; right: number; onChoose: (pin: Pin) => void; onClose: () => void }) {
  const close = useEffectEvent(onClose), { width, height } = useWindowDimensions(), { top, bottom } = useSafeAreaInsets(), /** With its border. Not known before it is drawn, and until then nobody sees it. */ [list, setList] = useState<number>();
  useEffect(() => {
    const { remove } = BackHandler.addEventListener("hardwareBackPress", () => { close(); return true; });
    return remove;
  }, []);
  return (
    <View className="absolute inset-0" accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("Close")} onPress={onClose} className="absolute inset-0" />
      <ScrollView onContentSizeChange={(_, entries) => setList(Math.ceil(entries) + 2)} style={{ position: "absolute", ...listAt(at, list ?? 0, { width, height, top, right, bottom }), opacity: list === undefined ? 0 : 1 }} className="rounded-[14px] border border-border bg-card">
        {pins.map(pin => {
          const name = nameOf(pin), words = wordsOf(pin);
          return (
            <Pressable key={pin.id} accessibilityRole="button" accessibilityLabel={`${name}, ${words}`} onPress={() => onChoose(pin)} className="min-h-14 flex-row items-center gap-3 px-3 py-2 active:bg-bg-active">
              <Face pin={pin} name={name} />
              <View className="flex-1">
                <Text numberOfLines={1} className="text-[15px]/[20px] font-medium text-foreground">{name}</Text>
                <Text numberOfLines={1} className="text-[14px]/[19px] text-text-secondary">{words}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
