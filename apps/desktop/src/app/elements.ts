/** Drawings from lucide-react, put in by build.mjs. */
declare const ICONS: Record<string, [tag: string, attributes: Record<string, string>][]>;

export type Child = Node | string | false | null | undefined;
type Properties = Record<string, string | boolean | null | undefined | ((event: Event) => void)>;

/** Text always goes in as text, because servers choose their own names. */
export function h(tag: string, properties: Properties = {}, ...children: Child[]) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (typeof value === "function") element.addEventListener(name, value);
    else if (value === true) element.setAttribute(name, "");
    else if (typeof value === "string") element.setAttribute(name, value);
  }
  element.append(...children.filter(child => child !== false && child !== null && child !== undefined));
  return element;
}

export function icon(name: string, size = 16, look = "") {
  const svg = (tag: string, attributes: Record<string, string>) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) if (key !== "key") element.setAttribute(key, value);
    return element;
  };
  const drawing = svg("svg", { width: String(size), height: String(size), viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: look });
  drawing.append(...ICONS[name].map(([tag, attributes]) => svg(tag, attributes)));
  return drawing;
}

/** `focus` names a control, so that it keeps the focus when the view is drawn again. */
export const button = (label: Child | Child[], look: string, click: () => void, properties: Properties = {}) =>
  h("button", { type: "button", class: look, click, ...properties }, ...[label].flat());
