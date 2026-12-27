import { useEffect, useState, useSyncExternalStore } from "react";
import { BackHandler, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Appear } from "@/parts/appear";
import type { Edges } from "@/parts/artifact-view";
import { isDark } from "@/parts/contrast";
import { Floating } from "@/parts/floating";
import { Handle } from "@/parts/handle";
import { useKeyboardHeight } from "@/parts/keyboard";
import type { MenuItem } from "@/parts/menu";
import { Round, type RoundProps } from "@/parts/round";
import { useScreenReader } from "@/parts/screen-reader";
import { useCard } from "@/screens/artifacts";
import { useUnread, type createComments } from "@/screens/comments";
import { useFailedPin } from "@/screens/failed-pin";

/** Whether the controls of an artifact are shown. They only are over a page that is there. */
export function useControls(there: boolean) {
  const [open, setOpen] = useState(false), reader = useScreenReader();
  if (open && !there) setOpen(false);
  // A person who listens has no other way to put them away. For the others Android's Back leaves at once.
  useEffect(() => {
    if (!open || !reader) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => { setOpen(false); return true; });
    return () => back.remove();
  }, [open, reader]);
  return {
    open, setOpen,
    /** The person has touched the page. With a screen reader they only want to hear what is there. */
    touched() { if (!reader) setOpen(false); },
  };
}

interface Props extends Pick<ReturnType<typeof useControls>, "open" | "setOpen"> {
  library: Library;
  slug: string;
  title: string;
  /** The artifact's page on its server. */
  page: string;
  edges?: Edges;
  /** What the round button says of the version on the screen, if that needs saying. */
  tag?: string;
  /** A copy of the phone is open, so nothing that asks the server works. */
  offline?: boolean;
  /** What the menu offers about that copy. */
  keeping: MenuItem[];
  /** Who can open the artifact, if that is known. */
  audience?: string;
  comments: ReturnType<typeof createComments>;
  onComments: () => void;
  onVersions: () => void;
  onLeave: () => void;
}

const behind = (color?: string) => color === undefined ? undefined : isDark(color) ? "dark" as const : "light" as const;

/** One quiet button over an artifact. It brings the way back and what the person can do with the artifact. */
export function Controls({ library, slug, title, page, edges, tag, offline = false, keeping, audience, comments, open, setOpen, onComments, onVersions, onLeave }: Props) {
  const { controlsPlace, setControlsPlace, openInBrowser, share } = useData(), { top, bottom } = useSafeAreaInsets(), keyboard = useKeyboardHeight();
  const pin = usePin(library, slug), [used, setUsed] = useState(false), [menu, setMenu] = useState(false);
  const unread = useUnread(comments), badge = unread?.count ? unread.text : undefined, withUnread = (label: string) => badge ? `${label}, ${t("{n} unread", { n: badge })}` : label;
  const hide = () => setOpen(false), ios = Platform.OS === "ios";
  // An iPhone does not say what is at the bottom. Its glass can be read over the other kind of page too.
  const upper = behind(edges?.top), lower = behind(edges?.bottom || edges?.top);
  const above = top + (ios ? 0 : 8), below = keyboard ? keyboard + (ios ? 8 : bottom + 8) : ios ? Math.max(bottom, 16) : bottom + 16;
  const versions = () => { hide(); onVersions(); };
  const said: RoundProps["tag"] = tag === undefined ? undefined : offline ? { text: tag } : { text: tag, label: t("{version}. Versions", { version: tag }), onPress: versions };
  // The tag stays while the controls are shown, between the way back and the capsule.
  const handle = (!open || said) && (
    <Handle key="handle" icon="more" label={withUnread(t("Show controls"))} badge={badge} onPress={() => { setUsed(true); setMenu(false); setOpen(true); }} focus={used} page={controlsPlace.height < 0.5 ? upper : lower}
      tag={said} alone={open} taken={open ? { top: controlsPlace.side === "left" ? above + 56 : above, bottom: below + 74 } : undefined}
      place={controlsPlace} onPlace={setControlsPlace} top={above} bottom={below} />
  );
  if (!open) return <>{handle}<FailedPin library={library} /></>;
  const items: MenuItem[] = [...(pin ? [pin] : []), ...keeping, { title: t("Versions"), icon: "history", disabled: offline, onPress: versions }, { title: t("Open in browser"), icon: "external", disabled: offline, onPress: () => openInBrowser(library.baseUrl, page) }];
  return (
    <>
      {handle}
      {!menu && <Appear style={{ position: "absolute", top: above, left: ios ? 16 : 8 }}><Round icon="back" label={t("Back")} onPress={onLeave} focus page={upper} /></Appear>}
      {/* An open menu hangs on its button, which only cannot be seen then. */}
      {/* The system says how large the capsule is only while it comes, and it would stay where one without a height begins. So the height is fixed. */}
      <Appear style={{ position: "absolute", left: 0, right: 0, bottom: below, height: 66, alignItems: "center", justifyContent: "flex-end" }}>
        <View style={{ opacity: menu ? 0 : 1 }}>
          <Floating page={lower} onMenu={now => { setMenu(now); if (!now) hide(); }} actions={[
            ...(unread || offline ? [{ icon: "comments" as const, label: offline ? t("Comments, not available offline") : withUnread(t("Comments")), badge, disabled: offline, onPress: () => { hide(); onComments(); } }] : []),
            { icon: "share", label: offline ? t("Share, not available offline") : t("Share"), disabled: offline, onPress: () => { hide(); share(title, library.baseUrl + page); } },
            { icon: "more", label: t("More"), menu: [{ title: audience, items: items.map(item => ({ ...item, onPress() { hide(); item.onPress(); } })) }] },
          ]} />
        </View>
      </Appear>
    </>
  );
}

/** Only while the controls are away, which would lie over it: then it waits for the button or the library. */
const FailedPin = ({ library }: Pick<Props, "library">) => useFailedPin(library);

/** The same as in the menu of its card, which is the last one that the person has opened. */
function usePin(library: Library, slug: string): MenuItem | undefined {
  const { recents } = useData(), { pins, card } = useCard(library), find = () => recents(library).opened.find(each => each.slug === slug);
  // While a request runs, what the person wants counts, and after it what the server has said.
  const pinned = useSyncExternalStore(pins.subscribe, () => pins.wishes().find(({ artifact, running }) => running && artifact.slug === slug)?.pinned ?? find()?.pinned);
  if (pinned === undefined) return;
  return { title: pinned ? t("Unpin") : t("Pin"), icon: pinned ? "pin-off" : "pin", onPress: () => { const artifact = find(); if (artifact) card.onPin({ ...artifact, pinned }); } };
}
