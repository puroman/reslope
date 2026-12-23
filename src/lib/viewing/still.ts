import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const ACTIVE = new Set(["script", "iframe", "frame", "frameset", "object", "embed"]);
const NO_SCROLL = "<style>html,body{overflow:hidden!important;overscroll-behavior:none!important}</style>";

function isActive(element: Element): boolean {
  const value = (name: string) => element.attrs.find(attr => attr.name === name)?.value.toLowerCase() ?? "";
  if (element.tagName === "meta") return value("http-equiv") === "refresh";
  if (element.tagName === "link") return value("as") === "script" || /(^|\s)(modulepreload|prefetch)(\s|$)/.test(value("rel"));
  return ACTIVE.has(element.tagName);
}

const isHandler = ({ name, value }: Element["attrs"][number]) =>
  /^on|^srcdoc$/i.test(name) || /^(java|vb)script:/i.test(value.replace(/[\u0000-\u0020]/g, ""));

/** A page as a picture of itself: nothing runs, loads another page or scrolls. The sandbox still applies. */
export function stillPage(html: string): string {
  const document = parse(html, { scriptingEnabled: false }), pending: Node[] = [document];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if ("attrs" in node) node.attrs = node.attrs.filter(attr => !isHandler(attr));
    if ("content" in node) pending.push(node.content);
    if (!("childNodes" in node)) continue;
    node.childNodes = node.childNodes.filter(child => !("tagName" in child && isActive(child)));
    pending.push(...node.childNodes);
  }
  return serialize(document, { scriptingEnabled: false }).replace("</head>", `${NO_SCROLL}</head>`);
}
