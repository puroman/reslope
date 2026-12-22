type Trigger = { top: number; right: number; bottom: number };
type WindowBounds = { left: number; top: number; width: number; height: number };

function axis(start: number, span: number, wanted: number) {
  const max = Math.max(0, span - 16);
  const size = Math.min(wanted, max);
  const edge = start + span - 8;
  const fit = (offset: number) => Math.max(start + 8, Math.min(offset, edge - size));
  return { max, edge, size, fit };
}

export function menuPosition(button: Trigger, width: number, height: number, view: WindowBounds) {
  const x = axis(view.left, view.width, width), y = axis(view.top, view.height, height);
  const below = button.bottom + 6;
  const top = y.fit(below + y.size <= y.edge ? below : button.top - 6 - y.size);
  return { top, left: x.fit(button.right - x.size), maxHeight: y.max, maxWidth: x.max };
}
