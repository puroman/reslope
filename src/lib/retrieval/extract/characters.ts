const names = new Map(Object.entries({
  apos: "'", quot: '"', lt: "<", gt: ">", amp: "&", copy: "©", hellip: "…",
  laquo: "«", raquo: "»", ndash: "–", mdash: "—", emsp: " ", ensp: " ", nbsp: " ",
}));
const entity = /&([a-z]+|#(?:[0-9]+|x[\da-f]+));/gi;
const escape = /\\u([\da-fA-F]{4})/g;
function symbol(raw: string, name: string) {
  if (!name.startsWith("#")) return names.get(name.toLowerCase()) ?? raw;
  const number = name.slice(1);
  const code = Number(/^[xX]/.test(number) ? "0" + number : number);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
}
const unit = (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16));
export const decodeEntities = (text: string) => text.replace(entity, symbol);
export const decodeTokenText = (body: string) => decodeEntities(body.replace(escape, unit));
export const collapse = (text: string) => text.replace(/[\t \v\f]+/g, " ").replace(/ *\n+ */g, "\n").replace(/\n\n\n+/g, "\n\n").trim();
export const plainText = (bytes: Uint8Array) => collapse(new TextDecoder().decode(bytes));

// A passage points into the original file. Keep one boundary per shortened spelling.
function translate(source: string, pattern: RegExp, convert: typeof symbol) {
  const ends: number[] = [], removed = [0];
  const text = source.replace(pattern, (raw, value, index) => {
    const output = convert(raw, value);
    const lost = raw.length - output.length;
    if (lost) {
      ends.push(index + output.length - removed[ends.length]);
      removed.push(removed[removed.length - 1] + lost);
    }
    return output;
  });
  function restore(index: number) {
    let start = 0, length = ends.length;
    while (length) {
      const half = length >>> 1;
      if (ends[start + half] > index) length = half;
      else { start += half + 1; length -= half + 1; }
    }
    return index + removed[start];
  }
  return { text, restore };
}

export function decodeTokenOffsets(source: string) {
  const literal = translate(source, escape, unit);
  const html = translate(literal.text, entity, symbol);
  return { text: html.text, original: (at: number) => literal.restore(html.restore(at)) };
}

function marker(payload: string, encoded = true) {
  const padding = payload.length - payload.replace(/=+$/, "").length;
  const size = encoded ? Math.max(0, Math.floor(payload.length * .75) - padding) : payload.length;
  return `[base64 ${size} bytes]`;
}

export function replaceLongBase64Runs(input: string) {
  return input.replace(/data:[^\s"'<>()[\]{}]{196,}/gi, uri => {
    const at = uri.indexOf(",");
    return marker(uri.slice(at < 0 ? 5 : at + 1), at >= 0 && /;base64$/i.test(uri.substring(0, at)));
  }).replace(/[a-z0-9+/=]{201,}/gi, value => marker(value));
}
