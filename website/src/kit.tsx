import { useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { Check, Copy, Play } from "lucide-react";
import { LARGE, PICTURES, pictureFile, sceneFile, SMALL, type Picture, type SceneName } from "./pictures";

/* The parts of the marketing kit, with the styles of packages/ui/design/marketing.css. What shows the app is either the app
   itself in a frame, or a picture that `pictures.mts` takes of the running app. Nothing here draws it. */

export type Ground = "paper" | "sky" | "meadow" | "sun" | "clay" | "plum" | "night";
/** The screens under the headline. */
export type Screen = "library" | "apps" | "dashboards" | "templates" | "docs";
type Vars = CSSProperties & Record<`--${string}`, string | number>;

const DARK = "(prefers-color-scheme: dark)";
/** What a media query says. On the server and in the first render it says no. */
function useMedia(query: string) {
  return useSyncExternalStore(change => {
    const media = matchMedia(query);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, () => matchMedia(query).matches, () => false);
}

/** In the dark theme the sun is down. */
const AFTER_DARK: Record<SceneName, SceneName> = { noon: "night", dawn: "dusk", dusk: "dusk", night: "night" };
const sceneFiles = (name: SceneName) => ({ srcSet: `${sceneFile(name, SMALL)} ${SMALL}w, ${sceneFile(name)} ${LARGE}w`, sizes: "min(100vw, 1240px)" });

/** Four painted slopes. Another name fades in over the picture that is there. */
export function Scene({ name, dark = AFTER_DARK[name], horizon = "50%", id, first = false, className = "", children }: {
  name: SceneName; dark?: SceneName; horizon?: string; id?: string; /** It is in view when the page opens. */ first?: boolean; className?: string; children?: ReactNode;
}) {
  const [layers, setLayers] = useState([{ id: 0, name, dark, waits: false }]), top = layers[layers.length - 1];
  if (top.name !== name || top.dark !== dark) setLayers([top, { id: top.id + 1, name, dark, waits: true }]);
  const show = (layer: number) => setLayers(all => all.map(each => each.id === layer ? { ...each, waits: false } : each));
  return <section id={id} className={`mkt-scene ${className}`} data-scene={name} data-dark={dark} style={{ "--mkt-horizon": horizon } as Vars}>
    <div className="mkt-scene-sky" aria-hidden="true">
      {layers.map(layer => <picture key={layer.id} data-waits={layer.waits || undefined}>
        <source media={DARK} {...sceneFiles(layer.dark)} />
        <img src={sceneFile(layer.name)} {...sceneFiles(layer.name)} alt="" loading={first ? undefined : "lazy"} fetchPriority={first ? "high" : undefined} onLoad={() => show(layer.id)} />
      </picture>)}
    </div>
    {children}
  </section>;
}

/** One word of a headline on a label. With `onClick` it is a button. */
export function LabelWord({ ground = "sun", children, onClick, title }: { ground?: Ground; children: ReactNode; onClick?: () => void; title?: string }) {
  const props = { className: "mkt-label", "data-ground": ground, title };
  return onClick ? <button type="button" {...props} data-pop="" onClick={onClick}>{children}</button> : <span {...props}>{children}</span>;
}

type Look = { look?: "paper" | "glass"; size?: "small"; className?: string; children: ReactNode };
export function Pill({ look, size, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & Look) {
  return <button type="button" {...rest} className={`mkt-pill ${className}`} data-look={look} data-size={size} />;
}
export function PillLink({ href, look, size, className = "", children }: Look & { href: string }) {
  return <a href={href} className={`mkt-pill ${className}`} data-look={look} data-size={size}>{children}</a>;
}

/** Puts a text on the clipboard and says so on the button. `onBlocked` gets the text if the browser refuses. */
export function CopyPill({ text, children, onBlocked, ...rest }: Parameters<typeof Pill>[0] & { text: string; onBlocked: (text: string) => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { onBlocked(text); }
  };
  return <Pill {...rest} onClick={() => void copy()}>
    {copied ? <Check size={16} /> : <Copy size={16} />}<span aria-live="polite">{copied ? "Copied" : children}</span>
  </Pill>;
}

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void }) {
  return <div className="mkt-choices" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

const corner = ({ size: [w, h], corner }: (typeof PICTURES)[Picture]) => `${corner / w * 100}% / ${corner / h * 100}%`;

/** A picture of the running app, in the theme of the page. */
export function Shot({ name, alt, width, className = "", style }: { name: Picture; alt: string; width?: number | string; className?: string; style?: Vars }) {
  const picture = PICTURES[name], [w, h] = picture.size;
  return <picture className={`mkt-shot ${className}`} style={{ width: width ?? w, aspectRatio: `${w} / ${h}`, "--corner": corner(picture), ...style } as Vars}>
    <source media={DARK} srcSet={pictureFile(name, "dark")} />
    <img src={pictureFile(name, "light")} width={w} height={h} alt={alt} loading="lazy" />
  </picture>;
}

/** The app itself in a frame. Until somebody asks for it, a picture of the same screen, which costs kilobytes and not megabytes.
 *  `to` is the screen that it opens, and another `turn` opens it once more. */
function LiveApp({ page, title, picture, start, to, turn = 0, className = "" }: {
  page: "desktop" | "web" | "ios" | "android"; title: string; picture: Picture; /** The words on the button. */ start: string; to?: string; turn?: number; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null), shown = useRef(turn);
  const [state, setState] = useState<"picture" | "loading" | "live">("picture"), [src, setSrc] = useState(""), [scale, setScale] = useState(1);
  const { size: [w, h], corner: round } = PICTURES[picture], theme = useMedia(DARK) ? "dark" : "light";
  const send = (message: object) => frame.current?.contentWindow?.postMessage(message, "*");
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setScale(entry.contentRect.width / w); });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [w]);
  useEffect(() => { frame.current?.contentWindow?.postMessage({ type: "site:theme", theme }, "*"); }, [theme]);
  useEffect(() => {
    if (state !== "loading") return;
    const ready = ({ data, source }: MessageEvent) => { if (data?.type === "site:ready" && source === frame.current?.contentWindow) setState("live"); };
    addEventListener("message", ready);
    return () => removeEventListener("message", ready);
  }, [state]);
  useEffect(() => {
    if (state !== "live" || shown.current === turn) return;
    shown.current = turn;
    frame.current?.contentWindow?.postMessage({ type: "site:navigate", to }, "*");
  }, [state, to, turn]);
  const open = () => { shown.current = turn; setSrc(`app/${page}.html?${new URLSearchParams({ theme, ...(to && { path: to }) })}`); setState("loading"); };
  return <div ref={box} className={`mkt-app ${className}`} data-state={state} style={{ "--app-w": w, "--app-h": h, "--app-scale": scale, "--app-corner": round, "--corner": corner(PICTURES[picture]) } as Vars}>
    {state !== "live" && <picture>
      <source media={DARK} srcSet={pictureFile(picture, "dark")} />
      <img src={pictureFile(picture, "light")} width={w} height={h} alt={title} loading="lazy" />
    </picture>}
    {state !== "picture" && <iframe ref={frame} src={src} title={title} style={{ colorScheme: theme }} onLoad={() => { send({ type: "site:theme", theme }); send({ type: "site:desktop-glass", on: page === "desktop" }); }} />}
    {state !== "live" && <button type="button" className="mkt-app-start" onClick={open} disabled={state === "loading"} aria-label={`${start}: ${title}`}>
      <span className="mkt-pill" data-look="paper" data-size="small"><Play size={14} />{state === "loading" ? "Opening…" : start}</span>
    </button>}
  </div>;
}

/** The desktop app in its window, and on a narrow screen the web app. The style sheet shows the one that fits, and a picture that is not shown is not loaded. */
export function AppWindow({ screen, to, turn }: { screen: Screen; to: string; turn: number }) {
  const each = { start: "Try it here", to, turn, className: "mkt-window" };
  return <>
    <div className="mkt-wide"><LiveApp {...each} page="desktop" title="Reslope for macOS" picture={`desktop-${screen}`} /></div>
    <div className="mkt-narrow"><LiveApp {...each} page="web" title="Reslope in the browser" picture={`web-${screen}`} /></div>
  </>;
}

/** The phone app, running in a frame. */
export function LivePhone({ platform }: { platform: "ios" | "android" }) {
  return <div className="mkt-phone"><LiveApp page={platform} title={platform === "ios" ? "Reslope on iPhone" : "Reslope on Android"} picture={`phone-${platform}`} start="Try it" /></div>;
}

export function Panel({ ground, span, id, title, text, height, children }: { ground: Ground; span: 4 | 5 | 7; id?: string; height: number; title: ReactNode; text: ReactNode; children: ReactNode }) {
  return <article id={id} className="mkt-ground mkt-panel mkt-rise" data-ground={ground} data-span={span} style={{ "--art": `${height}px` } as Vars}>
    <div className="mkt-panel-words"><h3 className="mkt-card-title">{title}</h3><p className="mkt-quiet">{text}</p></div>
    <div className="mkt-panel-art">{children}</div>
  </article>;
}

export function Terminal({ copy, onBlocked, label, children }: { copy: string; onBlocked: (text: string) => void; label: string; children: ReactNode }) {
  return <div className="mkt-terminal"><CopyPill size="small" text={copy} onBlocked={onBlocked}>Copy</CopyPill><pre tabIndex={0} role="region" aria-label={label}><code>{children}</code></pre></div>;
}
