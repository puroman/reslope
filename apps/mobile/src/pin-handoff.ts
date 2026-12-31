import { readPage } from "./page-comments";

export type Offset = [number, number];
export type CheckPin = { current?: (done: (offset?: Offset) => void) => void };

// Keep rich text inside the copy. Only a pair of coordinates can leave it.
export const watchEdits = `(() => {
  const originals = new Map();
  document.addEventListener("beforeinput", e => {
    const editor = e.target.closest?.('[contenteditable]:not([contenteditable="false"])');
    if (editor && !originals.has(editor)) originals.set(editor, editor.innerHTML);
  }, true);
  globalThis.__reslopeEdited = () => [...originals].some(([el, old]) => el.isConnected && el.innerHTML !== old);
})();void 0`;

export const inspectPin = `(() => {
  const changed = el => {
    if (el.type === "radio" || el.type === "checkbox") return el.checked !== el.defaultChecked;
    if (el.tagName === "SELECT") {
      const options = [...el.options];
      const fallback = !el.multiple && el.size <= 1 && !options.some(o => o.defaultSelected)
        ? options.find(o => !o.disabled) : null;
      return options.some(o => o.selected !== (o.defaultSelected || o === fallback));
    }
    if (el.type === "file") return !!el.files.length;
    if (el.tagName === "INPUT") {
      const original = el.cloneNode();
      original.value = el.defaultValue;
      return el.value !== original.value;
    }
    return el.value !== el.defaultValue;
  };
  const edited = globalThis.__reslopeEdited?.() || [...document.querySelectorAll("textarea,select,input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset])")].some(changed);
  return JSON.stringify(edited ? null : [scrollX, scrollY]);
})()`;

export function position(text: string): Offset | undefined {
  const pair = readPage(text);
  if (Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite)) return [pair[0], pair[1]];
}
