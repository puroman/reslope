import type { CommentComposerTarget } from "@reslope/contracts/discussions/contracts";
import { fmtBytes } from "@reslope/ui/upload/core/files";
import { NavigationBar } from "expo-navigation-bar";
import { Stack } from "expo-router";
import { useTheme } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Library, type Version } from "@/data";
import { t } from "@/i18n";
import { Alert } from "@/parts/alert";
import { ArtifactView, type Edges } from "@/parts/artifact-view";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { isDark } from "@/parts/contrast";
import { Header, useTopSpace } from "@/parts/header";
import { useKeyboardHeight } from "@/parts/keyboard";
import { Loading } from "@/parts/loading";
import { Message } from "@/parts/message";
import { Comments, type Goal } from "@/screens/comment-list";
import { useComments } from "@/screens/comments";
import { Controls, useControls } from "@/screens/controls";
import { useReading, type Reading } from "@/screens/reading";
import { tagOf, useVersions, Versions, whoOpens } from "@/screens/versions";

interface Props {
  library: Library;
  slug: string;
  title: string;
  /** As the server names it: `document` for a file that it turns into pages. */
  kind?: string;
  /** Without it the newest one opens. */
  version?: string;
  /** The comment that the person came for. The comments open there. */
  goal?: Goal;
  /** To the library. */
  onBack: () => void;
  /** To where the person came from. */
  onLeave: () => void;
}

/** What an artifact shows of its server, by the server's names. Only the app's own page around it can answer that. */
const live = ["db", "user", "connectors"];

/** One artifact on the whole screen, with nothing of the app around it and one button over it. */
export function ArtifactPage({ library, slug, title, kind, version, goal, onBack, onLeave }: Props) {
  const { previewAddress, isGone, sendFor, beginSave, openInBrowser, openLink, recents } = useData(), [colors, setColors] = useState<Edges>();
  const { address, version: chosen, shown, stopped, problem, reading } = useReading((signal, which) => previewAddress(library, slug, signal, which), signal => isGone(library, slug, signal), version);
  const there = shown && !stopped && !problem, { open, setOpen, touched } = useControls(there), [list, setList] = useState(false), [said, setSaid] = useState<{ text: string; key: number; waits?: boolean }>();
  const comments = useComments(library, slug, there ? address?.versionId : undefined), [talk, setTalk] = useState(false), [comes, setComes] = useState(goal !== undefined);
  /** This phone's web view is too old for the app's own page. */
  const [unable, setUnable] = useState(false);
  /** The page saves this file, from the question on. It has no `answer` once the person has given theirs. */
  const [asking, setAsking] = useState<{ name: string; size: number; answer?: (yes: boolean) => void }>();
  /** The person has opened something since then. The app does not hear when the system's own sheet or browser closes. */
  const opened = useRef(false);
  /** The server is asked for another version. The page waits below, in case that does not open. */
  const [choosing, setChoosing] = useState(false), seen = shown && !choosing;
  const { answer, audience, doubt, again, look } = useVersions(library, slug, there ? address : undefined), known = answer?.ok ? answer.versions.find(({ id }) => id === address?.versionId) : undefined;
  // Without the page there is nothing to choose a version for. A new one has taken its place then, or comes.
  if (list && !there) setList(false);
  if (talk && !there) setTalk(false);
  if (comes && there && !talk) setTalk(true);
  if (choosing && !there) setChoosing(false);
  // The controls lie over the message, and once is enough.
  if (open && said && !said.waits) setSaid(undefined);
  const say = (text: string, waits?: boolean) => setSaid({ text, key: Date.now(), waits });
  // The plain link always opens the newest version, whatever that is by then. An older or the official one has its own.
  const named = (doubt || (known ? !known.current || known.official : chosen)) && address?.versionId, page = `/s/${encodeURIComponent(slug)}${named ? `?version=${encodeURIComponent(named)}` : ""}`;
  // The server offers a document as a download only if it could not make pages of it.
  const uses = address?.uses ?? [], unreadable = kind === "document" && uses.includes("downloads"), edges = seen && !unreadable ? colors : undefined;
  // Without the app's page around it an artifact gets nothing that it uses. It is then a page like any other.
  const framed = !unable && uses.length > 0 && !uses.includes("preview-frame");
  const shared = address && framed ? { baseUrl: library.baseUrl, slug, binding: address.binding, send: sendFor(library), onUnable: () => setUnable(true) } : undefined;
  const choose = async ({ id, number: n }: Version) => {
    setList(false);
    if (id === address?.versionId) return;
    setChoosing(true);
    const refused = await reading.choose(id);
    if (!refused) return;
    setChoosing(false);
    say(n === undefined ? t("Couldn’t open that version") : t("Couldn’t open version {n}", { n }));
  };
  /** One thing at a time: nothing opens over what the person has opened meanwhile. */
  const busy = !there || choosing || open || list || talk || asking;
  const compose = (file: string, target?: CommentComposerTarget) => {
    if (busy || !comments.place(file, target)) return false;
    setTalk(true);
    return true;
  };
  const save = async (name: string, size: number, signal: AbortSignal) => {
    if (busy) return;
    const agreed = await new Promise<boolean>(answer => {
      signal.addEventListener("abort", () => answer(false));
      setAsking({ name, size, answer });
    });
    setAsking(undefined);
    if (!agreed) return;
    const file = beginSave(name), end = () => setAsking(undefined);
    opened.current = false;
    setAsking({ name, size });
    return {
      add: file.add,
      async keep() {
        // Android opens nothing for an app that is not in front.
        if (opened.current || AppState.currentState === "background") {
          say(t("The file wasn’t saved"), true);
          throw new Error("The system's sheet would open over something else");
        }
        const kept = await file.keep();
        end();
        return kept;
      },
      drop() { end(); file.drop(); },
    };
  };
  const show = () => {
    reading.shown();
    if (!framed && uses.some(name => live.includes(name))) say(t("Its live data needs the browser"));
  };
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
    <Screen edges={edges} onEscape={open ? () => setOpen(false) : onLeave}>
      <Bars edges={edges} />
      <Header title={title} hidden={!stopped} />
      {address && (
        // Hears of a touch as the page does, and takes nothing from it.
        <View className="flex-1" onTouchStart={touched} accessibilityElementsHidden={choosing} importantForAccessibility={choosing ? "no-hide-descendants" : "auto"}>
          {unreadable ? <Unreadable key={address.versionId} title={title} onShow={reading.shown} onBrowser={() => openInBrowser(library.baseUrl, page)} />
            : <ArtifactView address={address.url} page={address.versionId} shared={shared} onShow={show} onEdges={setColors} onStop={reading.stopped}
                onFail={why => void reading.failed(why)} onLink={link => { opened.current = true; openLink(link); }} onCompose={compose} onSave={save} onPublish={look} />}
        </View>
      )}
      {there && !choosing && <Controls library={library} slug={slug} title={title} page={page} edges={edges} tag={tagOf(known)} audience={whoOpens(audience, recents(library).opened.some(each => each.slug === slug && each.own))}
        comments={comments} open={open} setOpen={now => { opened.current = true; setOpen(now); }} onComments={() => setTalk(true)} onVersions={() => { if (answer?.ok === false) again(); setList(true); }} onLeave={onLeave} />}
      <Comments library={library} comments={comments} open={talk} goal={comes ? goal : undefined} onLeave={onLeave} onClose={() => { setTalk(false); setComes(false); }} />
      <Versions library={library} answer={answer} shown={address?.versionId} open={list} onClose={() => setList(false)} onAgain={again} onChoose={version => void choose(version)} />
      <Alert open={asking?.answer !== undefined} title={t("Save this file?")} message={asking ? t("This artifact wants to save {name} ({size}).", { name: asking.name, size: fmtBytes(asking.size) }) : ""} action={t("Save")} onAction={() => asking?.answer?.(true)} onCancel={() => asking?.answer?.(false)} />
      {there && said && !(said.waits && (open || list || talk)) && <Message key={said.key} text={said.text} onDone={() => setSaid(undefined)} />}
      {(choosing || !shown && !stopped) && <View className="absolute inset-0 bg-background"><Loading label={title} /></View>}
    </Screen>
  );
}

/** In place of a document that has no pages. It can only be downloaded, which the web view does not do. */
function Unreadable({ title, onShow, onBrowser }: { title: string; onShow: () => void; onBrowser: () => void }) {
  const show = useEffectEvent(onShow);
  useEffect(() => show(), []);
  return <Centered icon="document" title={title} text={t("This file can’t be shown here")}><Button label={t("Open in browser")} onPress={onBrowser} /></Centered>;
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
