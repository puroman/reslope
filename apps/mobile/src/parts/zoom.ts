export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** How large a picture is, where 1 fits into its room, and how far its middle is from the middle of the room. */
export type Place = Point & { scale: number };

export const fit = (picture: Size, room: Size): Size => {
  const scale = Math.min(room.width / picture.width, room.height / picture.height);
  return { width: picture.width * scale, height: picture.height * scale };
};

/** The picture made larger `by` a factor, while what was under the fingers at `from` goes with them to `to`. Both are measured from the
    middle of the room. No edge of the picture comes further in than the edge of the room or, if it is smaller, than its place there. */
export function zoom({ scale, x, y }: Place, by: number, from: Point, to: Point, picture: Size, room: Size, most: number): Place {
  "worklet";
  const next = Math.min(most, Math.max(1, scale * by));
  const keep = (at: number, start: number, end: number, size: number, space: number) => {
    const free = Math.max(0, (size * next - space) / 2);
    return Math.min(free, Math.max(-free, end - (start - at) * next / scale));
  };
  return { scale: next, x: keep(x, from.x, to.x, picture.width, room.width), y: keep(y, from.y, to.y, picture.height, room.height) };
}
