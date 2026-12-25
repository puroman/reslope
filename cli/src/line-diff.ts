/** Compares two texts line by line, for `reslope versions diff`. */

/** With more changed lines than this the search for the shortest answer stops, and all lines between the first and last difference count as changed. */
const MOST_EDITS = 1000;
/** Unchanged lines shown around each change. */
const CONTEXT = 3;
type Line = [sign: " " | "-" | "+", text: string];

/** The shortest way from `a` to `b`, after Myers (1986). */
function edits(a: string[], b: string[]): Line[] {
  const replaced = (): Line[] => [...a.map((text): Line => ["-", text]), ...b.map((text): Line => ["+", text])];
  if (!a.length || !b.length) return replaced();
  const trace: Map<number, number>[] = [];
  let reach = new Map([[1, 0]]);
  const down = (from: Map<number, number>, k: number, d: number) => k === -d || k !== d && from.get(k - 1)! < from.get(k + 1)!;
  for (let d = 0; d <= MOST_EDITS; d++) {
    trace.push(reach);
    const further = new Map<number, number>();
    for (let k = -d; k <= d; k += 2) {
      let x = down(reach, k, d) ? reach.get(k + 1)! : reach.get(k - 1)! + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      further.set(k, x);
      if (x < a.length || x - k < b.length) continue;
      const lines: Line[] = [];
      for (let y = b.length, step = d; step >= 0; step--) {
        const from = trace[step], line = x - y, before = down(from, line, step) ? line + 1 : line - 1, start = step ? from.get(before)! : 0;
        while (x > start && y > start - before && (step || x > 0) && a[x - 1] === b[y - 1]) { lines.push([" ", a[--x]]); y--; }
        if (step) lines.push(before === line + 1 ? ["+", b[--y]] : ["-", a[--x]]);
      }
      return lines.reverse();
    }
    reach = further;
  }
  return replaced();
}

/** The changed lines with a few around them. A line "@@ -12 +14 @@" says where the next ones start in the old and the new text. */
export function changedLines(before: string, after: string): string[] {
  const a = before.split("\n"), b = after.split("\n");
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  const same = (text: string): Line => [" ", text], first = Math.max(0, head - CONTEXT);
  const lines = [...a.slice(first, head).map(same), ...edits(a.slice(head, a.length - tail), b.slice(head, b.length - tail)), ...a.slice(a.length - tail, a.length - tail + CONTEXT).map(same)];
  const near = new Set(lines.flatMap(([sign], at) => sign === " " ? [] : Array.from({ length: 2 * CONTEXT + 1 }, (_, i) => at + i - CONTEXT)));
  const shown: string[] = [];
  let old = first + 1, fresh = first + 1;
  for (const [at, [sign, text]] of lines.entries()) {
    if (near.has(at)) {
      if (!near.has(at - 1) || !at) shown.push(`@@ -${old} +${fresh} @@`);
      shown.push(sign + text);
    }
    if (sign !== "+") old++;
    if (sign !== "-") fresh++;
  }
  return shown;
}
