export interface Point { x: number; y: number }
/** The part of the window the panel can use. */
export interface Room { width: number; height: number }
export interface Box extends Room { left: number; top: number }
/** What the reader chose. A height of 0 follows the contents; `dock` is the width at a side. Browsers hold it in this form. */
export interface PanelSize { width: number; height: number; dock: number }
export type Side = "left" | "right";
export type Edge = "e" | "w" | "s" | "sw" | "se";

export const usualSize: PanelSize = { width: 380, height: 0, dock: 380 };
const LEAST = { width: 300, height: 200 }, WIDEST_DOCK = 720;
/** Free space around the floating panel and the cards, and the height of the bar. */
const MARGIN = 8, HEADER = 60;
/** Dropping the panel this close to a side docks it. */
const DOCK_ZONE = 64;

/** The upper limit gives way when the window has no room for both. */
const between = (least: number, value: number, most: number) => Math.max(least, Math.min(most, value));

export function parseSize(text: string | null): PanelSize {
  try {
    const { width, height, dock } = JSON.parse(text ?? "null");
    if ([width, height, dock].every(Number.isFinite)) return { width, height, dock };
  } catch { /* Nothing usable is stored. */ }
  return usualSize;
}

/** Where the floating panel stands: where the reader put it, else in the lower right corner. */
export function floatingBox({ size, contents, put, room }: {
  size: PanelSize; /** The height of what is inside, or 0 while unknown. */ contents: number; put: Point | null; room: Room;
}): Box & { mostHeight: number } {
  const mostHeight = Math.max(LEAST.height, room.height - HEADER - MARGIN);
  const width = between(LEAST.width, size.width, room.width - 2 * MARGIN);
  const height = size.height ? between(LEAST.height, size.height, mostHeight) : Math.min(contents || 320, mostHeight);
  const lowest = room.height - height - MARGIN;
  const corner = { x: room.width - width - 20, y: lowest };
  const { x, y } = put ?? corner;
  return { left: between(MARGIN, x, room.width - width - MARGIN), top: between(HEADER, y, lowest), width, height, mostHeight };
}

/** Moves one edge or corner of the panel. The opposite one stays, and so does a side that is not pulled. */
export function resized(edge: Edge, from: Box, by: Point, size: PanelSize, room: Room): { size: PanelSize; put: Point } {
  const right = from.left + from.width, next = { ...size };
  if (edge.includes("w")) next.width = between(LEAST.width, from.width - by.x, right - MARGIN);
  if (edge.includes("e")) next.width = between(LEAST.width, from.width + by.x, room.width - from.left - MARGIN);
  if (edge.includes("s")) next.height = between(LEAST.height, from.height + by.y, room.height - from.top - MARGIN);
  return { size: next, put: { x: edge.includes("w") ? right - next.width : from.left, y: from.top } };
}

export const dockLimits = (room: Room) => ({ least: LEAST.width, most: Math.min(WIDEST_DOCK, room.width * 0.6) });
export function dockWidth(wanted: number, room: Room) {
  const { least, most } = dockLimits(room);
  return between(least, wanted, most);
}
/** A docked panel leaves the page readable. In a narrower window the panel floats at first. */
const ROOMY = 1000;
export const isRoomy = (width: number) => width >= ROOMY;
export const parseSide = (text: string | null, room: Room): Side | null =>
  text === "left" || text === "right" ? text : text === "float" || !isRoomy(room.width) ? null : "right";
export const sideAt = (x: number, room: Room): Side | null => x < DOCK_ZONE ? "left" : x > room.width - DOCK_ZONE ? "right" : null;

/** How high the sheet on a phone stands. */
export type SheetStep = "mini" | "peek" | "full";
export const toggled = (step: SheetStep): SheetStep => step === "full" ? "peek" : "full";
/** The heights at which the sheet can rest, from the lowest. Keep in step with its classes and with floating-reader.css. */
export function sheetHeights(windowHeight: number, most: number): { step: SheetStep; height: number }[] {
  const mini = Math.min(most, Math.max(168, windowHeight * 0.3)), peek = Math.min(most, windowHeight * 0.48);
  // In a low window the two lowest are almost the same.
  return [...peek - mini > 48 ? [{ step: "mini" as const, height: mini }] : [], { step: "peek", height: peek }, { step: "full", height: most }];
}
/** Faster than this, in pixels per millisecond, a finger throws the sheet to the next height instead of the nearest. */
const THROW = 0.4;
/** Where the sheet comes to rest when the finger leaves it at this height; null closes it. A positive speed goes down. */
export function settled(rests: { step: SheetStep; height: number }[], height: number, speed: number): SheetStep | null {
  if (speed < -THROW) return (rests.find(rest => rest.height > height) ?? rests.at(-1)!).step;
  if (speed > THROW) return rests.filter(rest => rest.height < height).at(-1)?.step ?? null;
  if (height < rests[0]!.height / 2) return null;
  return rests.reduce((best, rest) => Math.abs(rest.height - height) < Math.abs(best.height - height) ? rest : best).step;
}

/** The part of the window in which a card may stand: under the bar, which ends at `top`, and beside a docked panel. */
export function cardStage(room: Room, dock: { side: Side; width: number } | null, top: number): Box {
  const taken = dock?.width ?? 0;
  return { left: MARGIN + (dock?.side === "left" ? taken : 0), top: top + MARGIN, width: room.width - taken - 2 * MARGIN, height: room.height - top - 2 * MARGIN };
}
const CARD_SIDES = ["right", "below", "above", "left"] as const;
export type CardSide = typeof CARD_SIDES[number];
const CARD_GAP = 10;
/**
 * Puts a card next to a place, without covering it when there is room. It keeps the side it had. While only the place
 * moves (`scrolling`) that holds without room as well, up to the edge of the stage, so the card never jumps.
 */
export function cardBox({ stage, place, size, kept, scrolling }: { stage: Box; place: Box | null; size: Room; kept?: CardSide | null; scrolling?: boolean }): Point & { side: CardSide | null } {
  const right = stage.left + stage.width - size.width, bottom = stage.top + stage.height - size.height;
  const inX = (x: number) => between(stage.left, x, right), inY = (y: number) => between(stage.top, y, bottom);
  if (!place) return { x: Math.max(stage.left, right), y: stage.top, side: null };
  const end = place.left + place.width, foot = place.top + place.height;
  const spots: Record<CardSide, Point> = {
    right: { x: end + CARD_GAP, y: inY(place.top) }, below: { x: inX(end - size.width), y: foot + CARD_GAP },
    above: { x: inX(end - size.width), y: place.top - CARD_GAP - size.height }, left: { x: place.left - CARD_GAP - size.width, y: inY(place.top) },
  };
  const fits = ({ x, y }: Point) => x >= stage.left && x <= right && y >= stage.top && y <= bottom;
  const roomier = stage.top + stage.height - foot >= place.top - stage.top ? "below" : "above";
  const side = kept && (scrolling || fits(spots[kept])) ? kept : CARD_SIDES.find(name => fits(spots[name])) ?? kept ?? roomier;
  return { x: inX(spots[side].x), y: inY(spots[side].y), side };
}
