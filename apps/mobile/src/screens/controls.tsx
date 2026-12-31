import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { AppState, BackHandler, Platform, Pressable, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { gone } from "@/parts/appear";
import type { Edges } from "@/parts/artifact-view";
import { isDark } from "@/parts/contrast";
import { useKeyboardHeight } from "@/parts/keyboard";
import type { MenuItem } from "@/parts/menu";
import type { Box } from "@/parts/group-shape";
import { ReaderGroup, type GroupNews, type GroupState } from "@/parts/reader-group";
import { useScreenReader } from "@/parts/screen-reader";
import { Header } from "@/parts/header";
import { Message } from "@/parts/message";
import { useCard } from "@/screens/artifacts";
import { useUnread, type createComments } from "@/screens/comments";
import { useFailedPin } from "@/screens/failed-pin";

/** What the controls of an artifact show. They only are over a page that is there. */
export function useControls(there: boolean) {
  const [state, setState] = useState<GroupState>("rest"), reader = useScreenReader(), open = state !== "rest", picks = state === "pick";
  if (open && !there) setState("rest");
  const back = () => setState(now => now === "more" ? "open" : "rest");
  // A person who listens has no other way to put them away. For the others Android's Back closes the menu or ends the choice of a place, and then leaves.
  const takes = state === "more" || picks || open && reader;
  useEffect(() => {
    if (!takes) return;
    const hears = BackHandler.addEventListener("hardwareBackPress", () => { back(); return true; });
    return () => hears.remove();
  }, [takes]);
  // Nobody chooses a place in an app that they do not see.
  useEffect(() => {
    if (!picks) return;
    const { remove } = AppState.addEventListener("change", now => { if (now === "background") setState("rest"); });
    return remove;
  }, [picks]);
  return {
    state, setState, back,
    /** The person has touched the page. With a screen reader they only want to hear what is there, and while they choose a place the page has the answer. */
    touched() { if (!reader && !picks) setState("rest"); },
  };
}

interface Props extends Pick<ReturnType<typeof useControls>, "state" | "setState"> {
  /** The page has the whole screen, and one button lies over it. Without this it is below a bar. */
  full: boolean;
  onFull: (full: boolean) => void;
  library: Library;
  slug: string;
  title: string;
  /** The artifact's page on its server. */
  page: string;
  edges?: Edges;
  /** What the group says of the version on the screen, if that needs saying. */
  tag?: string;
  /** Opens the newest version, if the one on the screen is an older one. */
  onLatest?: () => void;
  /** What the page has to say for a moment. */
  news?: GroupNews;
  /** A copy of the phone is open, so nothing that asks the server works. */
  offline?: boolean;
  /** Likes the artifact, if the person may. */
  like?: MenuItem;
  /** What the menu offers about that copy. */
  keeping: MenuItem[];
  /** Who can open the artifact, if that is known. */
  audience?: string;
  comments: ReturnType<typeof createComments>;
  /** How much of the right side the panel beside the page takes. */
  panel?: number;
  /** A sheet lies over the lower part of the page, as high as the comments when they open. */
  covered: boolean;
  onComments: () => void;
  /** Where they are on the screen, for what has to keep clear of them. */
  onBoxes: (boxes: Box[]) => void;
  /** The new comment is about the whole artifact, and not about a place that the person would tap. */
  onWhole: () => void;
  onVersions: () => void;
  onLeave: () => void;
  /** Only a link lets the person in here, to this version. So there is nothing to pass on, and the browser needs its own way: this page. */
  guest?: string;
}

const behind = (color?: string) => color === undefined ? undefined : isDark(color) ? "dark" as const : "light" as const;

/** The bar over an artifact, or on the full screen one quiet button. It opens to what the person can do with the artifact, and brings the way back. */
export function Controls({ full, onFull, library, slug, title, page, edges, tag, onLatest, news, offline = false, like, keeping, audience, comments, panel, covered, state, setState, onComments, onBoxes, onWhole, onVersions, onLeave, guest }: Props) {
  const { controlsPlace, setControlsPlace, openInBrowser, share } = useData(), { top, left, right, bottom } = useSafeAreaInsets(), keyboard = useKeyboardHeight();
  const pin = usePin(library, slug), failed = useFailedPin(library), ios = Platform.OS === "ios", away = offline ? undefined : onLatest;
  const unread = useUnread(comments), badge = !offline && unread?.count ? unread.text : undefined, withUnread = (label: string) => badge ? `${label}, ${t("{n} unread", { n: badge })}` : label;
  /** The group closes first, so that nothing opens over it. */
  const then = (act: () => void) => () => { setState("rest"); act(); }, versions = then(onVersions);
  /** Android's own page stops everything that moves, and the way back and the pins would stay behind it, half gone. */
  const pass = () => share(title, library.baseUrl + page);
  // An iPhone does not say what is at the bottom. Its glass can be read over the other kind of page too.
  const upper = behind(edges?.top), lower = behind(edges?.bottom || edges?.top);
  /** Android's sheet lies on the bar of the system and takes its part of the rest. */
  const bar = ios ? 0 : bottom;
  const above = top + (ios ? 0 : 8), below = ios ? Math.max(bottom, 16) : bottom + 16;
  const items: MenuItem[] = [...(pin ? [pin] : []), ...(like ? [like] : []), ...keeping, ...(guest ? [] : [{ title: t("Versions"), icon: "history" as const, disabled: offline, onPress: onVersions }]), { title: t("Open in browser"), icon: "external", disabled: offline, onPress: () => openInBrowser(library.baseUrl, guest ?? page) }];
  const barred = !full && state !== "pick", said = failed ?? news, clears = useEffectEvent(() => onBoxes([])), leaves = useEffectEvent(() => onFull(false));
  useEffect(() => { if (barred) clears(); }, [barred]);
  // Android's Back ends the full screen first.
  useEffect(() => {
    if (!full) return;
    const { remove } = BackHandler.addEventListener("hardwareBackPress", () => { leaves(); return true; });
    return remove;
  }, [full]);
  if (barred) return (
    <>
      <Header title={title} solid color={edges?.top || undefined} buttons={[
        ...(unread || offline ? [{ icon: "comments" as const, label: offline ? t("Comments, not available offline") : withUnread(t("Comments")), disabled: offline, onPress: onComments }] : []),
        { icon: "full", label: t("Full screen"), onPress: () => onFull(true) },
      ]} more={[
        ...(guest ? [] : [{ title: t("Share"), icon: "share" as const, disabled: offline, onPress: ios ? pass : () => { setTimeout(pass, gone); } }]),
        ...(away ? [{ title: t("Open the latest version"), icon: "outdated" as const, onPress: away }] : []), ...items,
      ]} />
      {tag !== undefined && <Pressable accessibilityRole="button" accessibilityLabel={t("{version}. Versions", { version: tag })} disabled={offline} onPress={onVersions}
        className="absolute top-2 self-center rounded-full border border-border bg-popover px-3 py-1 active:opacity-70"><Text className="text-[13px]/[18px] text-text-secondary">{tag}</Text></Pressable>}
      {said && <Message {...said} key={said.key} />}
    </>
  );
  return (
    <ReaderGroup state={state} onState={setState} label={withUnread(t("Show controls"))} badge={badge} onBack={onLeave}
      buttons={[
        { icon: "full-off", label: t("Exit full screen"), onPress: then(() => onFull(false)) },
        ...(guest ? [] : [{ icon: "share" as const, label: offline ? t("Share, not available offline") : t("Share"), disabled: offline, onPress: then(ios ? pass : () => { setTimeout(pass, gone); }) }]),
        ...(unread || offline ? [{ icon: "comments" as const, label: offline ? t("Comments, not available offline") : withUnread(t("Comments")), disabled: offline, onPress: then(onComments) }] : []),
      ]}
      menu={{ title: audience, items: items.map(item => ({ ...item, onPress: then(item.onPress) })) }}
      tag={tag === undefined ? undefined : offline ? { text: tag } : { text: tag, label: t("{version}. Versions", { version: tag }), onPress: versions, action: state !== "rest" && away ? { label: t("Latest"), about: t("Open the latest version"), onPress: then(away) } : undefined }}
      pick={{ text: t("Tap the part you want to comment on."), label: t("Whole page"), onPress: then(onWhole) }}
      news={failed ?? news}
      place={controlsPlace} onPlace={setControlsPlace} onBoxes={onBoxes} top={above} left={left} right={panel === undefined ? right : panel + 8} bottom={below}
      taken={keyboard && keyboard + (ios ? 8 : bottom + 8)} covered={covered ? height => bar + 0.6 * (height - bar) : undefined}
      page={controlsPlace.height < 0.5 ? upper : lower} corner={upper} />
  );
}

/** The same as in the menu of its card, which is the last one that the person has opened. */
function usePin(library: Library, slug: string): MenuItem | undefined {
  const { recents } = useData(), { pins, card } = useCard(library), find = () => recents(library).opened.find(each => each.slug === slug);
  // While a request runs, what the person wants counts, and after it what the server has said.
  const pinned = useSyncExternalStore(pins.subscribe, () => pins.wishes().find(({ artifact, running }) => running && artifact.slug === slug)?.pinned ?? find()?.pinned);
  if (pinned === undefined) return;
  return { title: pinned ? t("Unpin") : t("Pin"), icon: pinned ? "pin-off" : "pin", onPress: () => { const artifact = find(); if (artifact) card.onPin({ ...artifact, pinned }); } };
}
