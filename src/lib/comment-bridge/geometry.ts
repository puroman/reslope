export type Point = { x: number; y: number };
export type Box = { left: number; top: number; width: number; height: number };
type Region = { kind: "point"; point: Point } | { kind: "rect"; rect: Point & { width: number; height: number } };

/** Pure arithmetic. Like every factory in this folder it is serialised into the page, so it may not use its module's scope. */
export function bridgeGeometry() {
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
  /** Turns a normalised point back by a clockwise page rotation. */
  function unrotate(point: Point, angle: number): Point {
    for (let turns = ((angle / 90) % 4 + 4) % 4; turns >= 1; turns--) point = { x: point.y, y: 1 - point.x };
    return point;
  }
  const rotate = (point: Point, angle: number) => unrotate(point, 360 - angle % 360);
  function overlap(a: Box, b: Box): Box {
    const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
    return { left, top, width: Math.min(a.left + a.width, b.left + b.width) - left, height: Math.min(a.top + a.height, b.top + b.height) - top };
  }
  function between(a: Point, b: Point): Box {
    return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  }
  /** Where the whole picture lies when CSS fits it into its content box. A cropped picture is larger than the box. */
  function picture(content: Box, natural: { width: number; height: number }, fit: string, position: string): Box {
    if (fit === "fill" || !natural.width || !natural.height) return content;
    const across = content.width / natural.width, down = content.height / natural.height;
    const scale = fit === "cover" ? Math.max(across, down) : fit === "none" ? 1 : Math.min(across, down, fit === "scale-down" ? 1 : Infinity);
    const width = natural.width * scale, height = natural.height * scale;
    const [x, y] = position.split(" ").map(value => (free: number) => value.endsWith("px") ? parseFloat(value) : free * (/^[\d.-]+%$/.test(value) ? parseFloat(value) / 100 : .5));
    return { left: content.left + x(content.width - width), top: content.top + y(content.height - height), width, height };
  }
  /** `shown` is the part of `whole` that the reader can see. A press outside it is no location; a drag may end outside it. */
  function region(start: Point, end: Point, whole: Box, shown: Box, angle: number): Region | null {
    const inside = { x: clamp(end.x, shown.left, shown.left + shown.width), y: clamp(end.y, shown.top, shown.top + shown.height) };
    if (shown.width <= 0 || shown.height <= 0 || start.x !== clamp(start.x, shown.left, shown.left + shown.width) || start.y !== clamp(start.y, shown.top, shown.top + shown.height)) return null;
    const normal = (point: Point) => unrotate({ x: (point.x - whole.left) / whole.width, y: (point.y - whole.top) / whole.height }, angle);
    const point = normal(inside), rect = between(normal(start), point);
    return Math.hypot(start.x - end.x, start.y - end.y) < 5 || !rect.width || !rect.height
      ? { kind: "point", point } : { kind: "rect", rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height } };
  }
  function project(value: Region, whole: Box, angle: number): Box {
    const corner = value.kind === "point" ? value.point : value.rect;
    const far = value.kind === "point" ? value.point : { x: value.rect.x + value.rect.width, y: value.rect.y + value.rect.height };
    const box = between(rotate(corner, angle), rotate(far, angle));
    return { left: whole.left + box.left * whole.width, top: whole.top + box.top * whole.height, width: box.width * whole.width, height: box.height * whole.height };
  }
  return { clamp, unrotate, rotate, overlap, between, picture, region, project };
}
