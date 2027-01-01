import { useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { ArrowUp, Check, CheckCircle2, ChevronRight, Copy, Maximize2, Mic, Pause, Play, Plus } from "lucide-react";
import type { Mode } from "./content";
import { LARGE, PICTURES, pictureFile, sceneFile, SMALL, type Picture, type SceneName } from "./pictures";

/* The parts of the marketing kit, with the styles of packages/ui/design/marketing.css. What shows the app is either the app
   itself in a frame, or a picture that `pictures.mts` takes of the running app. Nothing here draws it. */

export type Ground = "paper" | "sky" | "meadow" | "sun" | "clay" | "plum" | "night";
/** The screens under the headline. */
export type Screen = "library" | "apps" | "games" | "dashboards" | "templates" | "docs";
type Vars = CSSProperties & Record<`--${string}`, string | number>;

const DARK = "(prefers-color-scheme: dark)";
const REDUCED = "(prefers-reduced-motion: reduce)";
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
const sceneFiles = (name: SceneName, first = false) => ({
  srcSet: `${sceneFile(name, SMALL)} ${SMALL}w, ${sceneFile(name)} ${LARGE}w`,
  // Lazy scenes can use their panel's actual width, including the five-column phone panel.
  sizes: first ? "min(100vw, 1240px)" : "auto, min(100vw, 1240px)",
});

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
        <source media={DARK} {...sceneFiles(layer.dark, first)} />
        <img src={sceneFile(layer.name)} {...sceneFiles(layer.name, first)} alt="" loading={first ? undefined : "lazy"} fetchPriority={first ? "high" : undefined} onLoad={() => show(layer.id)} />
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
function LiveApp({ page, title, picture, start, to, turn = 0, className = "", onStart }: {
  page: "desktop" | "web" | "ios" | "android"; title: string; picture: Picture; /** The words on the button. */ start: string; to?: string; turn?: number; className?: string; onStart?: () => void;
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
  const open = () => {
    shown.current = turn;
    setSrc(`app/${page}.html?${new URLSearchParams({ theme, ...(to && { path: to }) })}`);
    setState("loading");
    onStart?.();
  };
  return <div ref={box} className={`mkt-app ${className}`} data-state={state} data-picture={picture} style={{ "--app-w": w, "--app-h": h, "--app-scale": scale, "--app-corner": round, "--corner": corner(PICTURES[picture]) } as Vars}>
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
export function AppWindow({ screen, to, turn, onStart }: { screen: Screen; to: string; turn: number; onStart?: () => void }) {
  const each = { start: "Try it here", to, turn, className: "mkt-window", onStart };
  return <>
    <div className="mkt-wide"><LiveApp {...each} page="desktop" title="Reslope for macOS" picture={`desktop-${screen}`} /></div>
    <div className="mkt-narrow"><LiveApp {...each} page="web" title="Reslope in the browser" picture={`web-${screen}`} /></div>
  </>;
}

/** The phone app, running in a frame. */
export function LivePhone({ platform }: { platform: "ios" | "android" }) {
  return <div className="mkt-phone"><LiveApp page={platform} title={platform === "ios" ? "Reslope on iPhone" : "Reslope on Android"} picture={`phone-${platform}`} start="Try it" /></div>;
}

const STEP_LABELS = ["1. Chat", "2. Desktop", "3. Mobile"] as const;
const STEP_MS = [4400, 3800, 3400] as const;

/** Animated 3-step hero story: AI chat -> Reslope desktop (with feature highlight) -> Reslope on iPhone. */
export function HeroStory({ mode, turn }: { mode: Mode; turn: number }) {
  const reduced = useMedia(REDUCED);
  const [auto, setAuto] = useState(true);
  const [chosen, setChosen] = useState<0 | 1 | 2>(0);
  const [picked, setPicked] = useState<0 | 1 | 2 | null>(null);
  const [lastTurn, setLastTurn] = useState(turn);
  const [replay, setReplay] = useState(0);
  const [beat, setBeat] = useState<1 | 2 | 3 | 4>(1);
  const [featureReady, setFeatureReady] = useState(false);
  const [desktopLive, setDesktopLive] = useState(false);

  // Restart the 3-step story from Chat whenever the visitor picks a new mode (unless Desktop is already live).
  if (lastTurn !== turn) {
    setLastTurn(turn);
    if (!desktopLive) {
      setPicked(null);
      setChosen(0);
      setAuto(true);
      setBeat(1);
      setFeatureReady(false);
    }
  }

  const playing = !reduced && auto;
  const step: 0 | 1 | 2 = picked !== null ? picked : reduced ? 1 : chosen;
  const shownBeat = reduced || step !== 0 ? 4 : beat;
  const showFeature = !reduced && step === 1 && !desktopLive && featureReady;

  // Auto-advance step 0 -> 1 -> 2 -> 0 while playing.
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      const next = ((step + 1) % 3) as 0 | 1 | 2;
      setPicked(null);
      setChosen(next);
      setBeat(next === 0 ? 1 : 4);
      setFeatureReady(false);
    }, STEP_MS[step]);
    return () => clearTimeout(timer);
  }, [playing, step, turn]);

  // Animate conversation beats inside Step 0 (Chat).
  useEffect(() => {
    if (reduced || step !== 0) return;
    const timers = [
      setTimeout(() => setBeat(2), 700),
      setTimeout(() => setBeat(3), 1750),
      setTimeout(() => setBeat(4), 2550),
    ];
    return () => { for (const timer of timers) clearTimeout(timer); };
  }, [step, turn, replay, reduced]);

  // Reveal the real Desktop feature Shot smoothly during Step 1 (Desktop).
  useEffect(() => {
    if (reduced || step !== 1 || desktopLive) return;
    const timer = setTimeout(() => setFeatureReady(true), 420);
    return () => clearTimeout(timer);
  }, [step, turn, replay, reduced, desktopLive]);

  const chooseStep = (next: 0 | 1 | 2) => {
    setPicked(next);
    setChosen(next);
    setAuto(false);
    setBeat(next === 0 ? 1 : 4);
    setFeatureReady(false);
    setReplay(count => count + 1);
  };

  const togglePlay = () => {
    if (reduced) return;
    if (!auto) {
      setPicked(null);
      setChosen(step);
    }
    setAuto(was => !was);
  };

  const { chat, desktop, mobile } = mode.story;
  const stepName = step === 0 ? "chat" : step === 1 ? "desktop" : "phone";

  return <div className="mkt-story" data-step={stepName} data-playing={playing ? "on" : "off"} style={{ "--mkt-step-ms": `${STEP_MS[step]}ms` } as Vars}>
    <div className="mkt-story-grid">
      {/* Step 1: Animated AI chat */}
      <div className="mkt-story-slot mkt-story-chat" data-focus={step === 0 ? "on" : "off"} onClick={() => chooseStep(0)}>
        <div className="mkt-chat" aria-label={`${chat.agent} conversation`}>
          <div className="mkt-chat-bar">
            <span className="mkt-chat-lights" aria-hidden="true"><i /><i /><i /></span>
            <span className="mkt-chat-agent">{chat.agent}<ChevronRight size={14} /></span>
          </div>
          <div className="mkt-chat-thread" key={`${mode.word}-${step === 0 ? replay : "idle"}`}>
            <p className="mkt-chat-msg mkt-chat-user" data-shown={shownBeat >= 1 ? "on" : "off"}>{chat.ask}</p>
            <p className="mkt-chat-thought" data-shown={shownBeat >= 2 ? "on" : "off"}>{chat.thought}<ChevronRight size={14} /></p>
            <p className="mkt-chat-msg mkt-chat-bot" data-shown={shownBeat >= 2 ? "on" : "off"}>{chat.built}</p>
            <p className="mkt-chat-task" data-shown={shownBeat >= 2 ? "on" : "off"}><CheckCircle2 size={14} /><span>{chat.artifact}</span></p>
            <p className="mkt-chat-msg mkt-chat-user" data-shown={shownBeat >= 3 ? "on" : "off"}>{chat.send}</p>
            <p className="mkt-chat-msg mkt-chat-bot" data-shown={shownBeat >= 4 ? "on" : "off"}>{chat.done}</p>
          </div>
          <div className="mkt-chat-compose" aria-hidden="true">
            <span className="mkt-chat-placeholder">Send a message</span>
            <span className="mkt-chat-tools">
              <Plus size={14} />
              <span className="mkt-chat-tools-right"><Mic size={14} /><span className="mkt-chat-send"><ArrowUp size={14} /></span></span>
            </span>
          </div>
        </div>
      </div>

      {/* Step 2: Real Reslope Desktop App + animated feature overlay */}
      <div className="mkt-story-slot mkt-story-desktop" data-focus={step === 1 ? "on" : "off"} onClick={() => { if (step !== 1) chooseStep(1); }}>
        <div className="mkt-story-desktop-frame">
          <AppWindow screen={mode.screen} to={mode.to} turn={turn} onStart={() => { setDesktopLive(true); setAuto(false); setPicked(1); setChosen(1); setFeatureReady(false); }} />
          {showFeature && desktop && <div className="mkt-story-pop" data-kind={desktop.kind} aria-hidden="true">
            <span className="mkt-story-tag">{desktop.caption}</span>
            <div className="mkt-story-feature-wrap">
              <Shot className="mkt-story-feature" name={desktop.feature} alt={desktop.alt} width="100%" />
            </div>
          </div>}
        </div>
      </div>

      {/* Step 3: Real Reslope iPhone App with that artifact opened */}
      <div className="mkt-story-slot mkt-story-phone" data-focus={step === 2 ? "on" : "off"} onClick={() => { if (step !== 2) chooseStep(2); }}>
        <div className="mkt-story-phone-frame">
          {step === 2 && !reduced && <span className="mkt-story-tag mkt-story-phone-tag" aria-hidden="true">{mobile.caption}</span>}
          <LiveApp page="ios" title="Reslope on iPhone" picture={`phone-${mode.screen}`} start="Try it" to={mode.phoneTo} turn={turn} className="mkt-hero-phone" onStart={() => { setAuto(false); setPicked(2); setChosen(2); }} />
        </div>
      </div>
    </div>

    {/* 3-step controls + play/pause */}
    <div className="mkt-story-nav">
      <div className="mkt-choices mkt-story-steps" role="group" aria-label="Story steps">
        {STEP_LABELS.map((label, at) => (
          <button key={label} type="button" aria-pressed={step === at} onClick={() => chooseStep(at as 0 | 1 | 2)}>
            <span>{label}</span>
            {step === at && playing && <i className="mkt-story-bar" key={`${mode.word}-${step}-${replay}`} aria-hidden="true" />}
          </button>
        ))}
      </div>
      {!reduced && <button type="button" className="mkt-story-play" onClick={togglePlay} aria-label={playing ? "Pause story" : "Play story"}>
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>}
      {mode.showcase && <PillLink href={mode.showcase.href} size="small"><Maximize2 size={14} />{mode.showcase.label}</PillLink>}
    </div>
  </div>;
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
