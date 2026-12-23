import type { PreviewPlace } from "@reslope/contracts/discussions/contracts";

/** The comment that is being written has a place as well. */
export const DRAFT_PLACE = "draft-comment";
export const PIN = 28;
/** Pins keep this far from the block they belong to, and this far from the edge, where the page may have a scrollbar. */
const BESIDE = 6, EDGE = 16;

export interface PinSpot { x: number; y: number; ids: string[] }
/** Where the pins stand: beside the text, level with the comment. Pins that would cover each other share one. */
export function pinSpots(places: readonly PreviewPlace[], room: { width: number; height: number }): PinSpot[] {
  const spots: PinSpot[] = [];
  for (const { threadId, y, height, edge, seen } of places) {
    if (!seen) continue;
    const x = Math.max(0, Math.min(edge + BESIDE, room.width - PIN - EDGE));
    const top = Math.max(2, Math.min(y + Math.min(height, PIN) / 2 - PIN / 2, room.height - PIN - 2));
    const near = spots.find(spot => Math.hypot(spot.x - x, spot.y - top) < PIN);
    if (near) near.ids.push(threadId); else spots.push({ x, y: top, ids: [threadId] });
  }
  return spots;
}
