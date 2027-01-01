/** SVG path data only. Read one complete argument group at a time, including
 * implicit repeats and the two single-digit flags of an elliptical arc. The phones
 * draw it with a parser that throws at a number beyond a float, and at a space
 * between such a flag and its comma, so both are refused here. */
const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
export function isInstanceMark(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4000 || !/^[ \t\r\n]*[Mm]/.test(value)) return false;
  const number = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  const space = /[ \t\r\n]*/y;
  let at = 0, command = "", drawn = false;
  const skipSpace = () => {
    space.lastIndex = at;
    space.test(value);
    at = space.lastIndex;
  };
  skipSpace();
  while (at < value.length) {
    const next = value[at].toUpperCase();
    const explicit = /[a-zA-Z]/.test(value[at]) && Object.hasOwn(arity, next);
    if (explicit) {
      command = next;
      at++;
      skipSpace();
    } else if (!command || command === "Z") return false;
    for (let i = 0; i < arity[command]; i++) {
      if ((i || !explicit) && value[at] === ",") {
        if (command === "A" && (i === 4 || i === 5) && /\s/.test(value[at - 1]!)) return false;
        at++;
        skipSpace();
      }
      if (command === "A" && (i === 3 || i === 4)) {
        if (value[at] !== "0" && value[at] !== "1") return false;
        at++;
      } else {
        number.lastIndex = at;
        const token = number.exec(value);
        if (!token || !(Math.abs(Number(token[0])) < 1e4)) return false;
        if (command === "A" && i < 2 && /^[+-]/.test(token[0])) return false;
        at = number.lastIndex;
      }
      skipSpace();
    }
    if (command === "M") command = "L";
    else if (command !== "Z") drawn = true;
  }
  return drawn;
}
