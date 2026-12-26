import type { PreviewAddress } from "@reslope/contracts/browser";
import { NavigationBar } from "expo-navigation-bar";
import { Stack, useFocusEffect } from "expo-router";
import { useTheme } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { useCallback, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Library, type Version } from "@/data";
import { t } from "@/i18n";
import { ArtifactView, type Edges } from "@/parts/artifact-view";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { isDark } from "@/parts/contrast";
import { Header, useTopSpace } from "@/parts/header";
import { useKeyboardHeight } from "@/parts/keyboard";
import { Loading } from "@/parts/loading";
import { Message } from "@/parts/message";
import { Comments } from "@/screens/comment-list";
import { useComments } from "@/screens/comments";
import { Controls, useControls } from "@/screens/controls";
import { useReading, type Reading } from "@/screens/reading";
import { tagOf, useVersions, Versions, whoOpens } from "@/screens/versions";

interface Props {
  library: Library;
  slug: string;
  title: string;
  /** Without it the newest one opens. */
  version?: string;
  /** To the library. */
  onBack: () => void;
  /** To where the person came from. */
  onLeave: () => void;
}

/** What an artifact can use of the server while the app shows it, by the server's names. */
const able = ["db", "user"];
/** Without a list there is nothing special about it. A name that the app does not know is something it cannot do. */
const opensHere = ({ uses = [] }: PreviewAddress) => uses.every(name => able.includes(name));

/** One artifact on the whole screen, with nothing of the app around it and one button over it. */
export function ArtifactPage({ library, slug, title, version, onBack, onLeave }: Props) {
  const { previewAddress, sendFor, openInBrowser, openLink, recents } = useData(), [edges, setEdges] = useState<Edges>();
  const { address, version: chosen, shown, stopped, problem, reading } = useReading((signal, which) => previewAddress(library, slug, signal, which), version);
  const there = shown && !stopped && !problem, { open, setOpen, touched } = useControls(there), [list, setList] = useState(false), [failed, setFailed] = useState<{ text: string; key: number }>();
  const comments = useComments(library, slug, there ? address?.versionId : undefined), [talk, setTalk] = useState(false);
  /** This phone's web view is too old to show an artifact that uses anything. */
  const [unable, setUnable] = useState(false);
  /** The server is asked for another version. The page waits below, in case that does not open. */
  const [choosing, setChoosing] = useState(false), seen = shown && !choosing;
  const { answer, audience, again } = useVersions(library, slug, there ? address : undefined), known = answer?.ok ? answer.versions.find(({ id }) => id === address?.versionId) : undefined;
  // Without the page there is nothing to choose a version for. A new one has taken its place then, or comes.
  if (list && !there) setList(false);
  if (talk && !there) setTalk(false);
  if (choosing && !there) setChoosing(false);
  // The controls lie over the message, and once is enough.
  if (open && failed) setFailed(undefined);
  const pageOf = (id?: string) => `/s/${encodeURIComponent(slug)}${id ? `?version=${encodeURIComponent(id)}` : ""}`;
  // The plain link always opens the newest version, whatever that is by then. An older or the official one has its own.
  const page = pageOf((known ? !known.current || known.official : chosen) ? address?.versionId : undefined), elsewhere = address && (unable || !opensHere(address)) && page;
  const shared = address?.uses?.length ? { baseUrl: library.baseUrl, slug, binding: address.binding, send: sendFor(library), onUnable: () => setUnable(true) } : undefined;
  const choose = async ({ id, number: n }: Version) => {
    setList(false);
    if (id === address?.versionId) return;
    setChoosing(true);
    const refused = await reading.choose(id, opensHere);
    if (!refused) return;
    setChoosing(false);
    if (refused.ok) openInBrowser(library.baseUrl, pageOf(id));
    else setFailed({ key: Date.now(), text: n === undefined ? t("Couldn’t open that version") : t("Couldn’t open version {n}", { n }) });
  };
  // Only in front: something else can lie above this page by now, and going back would close that.
  useFocusEffect(useCallback(() => {
    if (!elsewhere) return;
    openInBrowser(library.baseUrl, elsewhere);
    onLeave();
  }, [elsewhere, library, openInBrowser, onLeave]));
  if (problem) {
    return (
      <View className="flex-1 bg-background">
        <Bars />
        <Header title={problem === "missing" ? "" : title} />
        <Unopened problem={problem} library={library} onBack={onBack} onOpen={() => void reading.open()} />
      </View>
    );
  }
  return (
    <Screen edges={seen ? edges : undefined} onEscape={open ? () => setOpen(false) : onLeave}>
      <Bars edges={seen ? edges : undefined} />
      <Header title={title} hidden={!stopped} />
      {address && !elsewhere && (
        // Hears of a touch as the page does, and takes nothing from it.
        <View className="flex-1" onTouchStart={touched} accessibilityElementsHidden={choosing} importantForAccessibility={choosing ? "no-hide-descendants" : "auto"}>
          <ArtifactView address={address.url} page={address.versionId} shared={shared} onShow={reading.shown} onEdges={setEdges} onStop={reading.stopped}
            onFail={why => void reading.failed(why)} onLink={openLink} />
        </View>
      )}
      {there && !choosing && <Controls library={library} slug={slug} title={title} page={page} edges={edges} tag={tagOf(known)} audience={whoOpens(audience, recents(library).opened.some(each => each.slug === slug && each.own))}
        comments={comments} open={open} setOpen={setOpen} onComments={() => setTalk(true)} onVersions={() => setList(true)} onLeave={onLeave} />}
      <Comments library={library} comments={comments} open={talk} onClose={() => setTalk(false)} />
      <Versions library={library} answer={answer} shown={address?.versionId} open={list} onClose={() => setList(false)} onAgain={again} onChoose={version => void choose(version)} />
      {there && failed && <Message key={failed.key} text={failed.text} onDone={() => setFailed(undefined)} />}
      {(choosing || !shown && !stopped) && <View className="absolute inset-0 bg-background"><Loading label={title} /></View>}
    </Screen>
  );
}

/** Makes the clock and Android's buttons light or dark as the page behind them needs it, and as the app has them without one. */
function Bars({ edges }: { edges?: Edges }) {
  const { dark } = useTheme(), [clock, buttons] = [edges?.top, edges?.bottom].map(color => (color ? isDark(color) : dark) ? "light" as const : "dark" as const);
  // Each screen of an iPhone has its own clock.
  return Platform.OS === "ios" ? <Stack.Screen options={{ statusBarStyle: clock }} /> : <><StatusBar style={clock} /><NavigationBar style={buttons} /></>;
}

/** An iPhone's web view fills the screen: the system keeps the start of the page below the clock and puts its color around it.
    Android's does not know how, so there the page has the screen below the clock and above the three buttons, if there are any,
    and the app continues its colors. It ends above the keyboard too, which would hide the field that the person types in. */
function Screen({ edges, onEscape, children }: { edges?: Edges; onEscape: () => void; children: ReactNode }) {
  const top = useTopSpace(), { bottom } = useSafeAreaInsets(), keyboard = useKeyboardHeight();
  // VoiceOver's gesture for back has to work from inside the page too, where nothing else hears it. If this view may collapse, the
  // system gets the page beside it and not in it.
  if (Platform.OS === "ios") return <View className="flex-1 bg-background" collapsable={false} onAccessibilityEscape={onEscape}>{children}</View>;
  // The line that stands for gestures needs less, and a page may run under that.
  const height = bottom > 40 ? bottom : 0;
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: top, paddingBottom: keyboard ? keyboard + bottom : height, ...(edges && { backgroundColor: edges.top }) }}>
      {children}
      <View className="absolute inset-x-0 bottom-0" style={{ height, backgroundColor: edges?.bottom }} />
    </View>
  );
}

function Unopened({ problem, library: { name, email, person }, onBack, onOpen }: { problem: NonNullable<Reading["problem"]>; library: Library; onBack: () => void; onOpen: () => void }) {
  switch (problem) {
    case "missing": return <Centered icon="missing" title={t("This artifact isn’t here")} text={t("It was deleted, or it isn’t shared with {email}.", { email: email || person })}><Button label={t("Back to the library")} onPress={onBack} /></Centered>;
    case "deadlink": return <Centered icon="missing" title={t("This page isn’t here")} text={t("A link in this artifact leads to a page that doesn’t exist.")}><Button label={t("Go to the first page")} onPress={onOpen} /></Centered>;
    case "unreachable": return <Centered icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
    case "problem": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("The server had a problem. Try again in a moment.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
  }
}
