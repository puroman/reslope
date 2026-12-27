import type { CommentComposerTarget, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { carries } from "@reslope/ui/comments/core/placement";
import { fmtBytes } from "@reslope/ui/upload/core/files";
import { NavigationBar } from "expo-navigation-bar";
import { Stack } from "expo-router";
import { useTheme } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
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
import type { MenuItem } from "@/parts/menu";
import type { MessageProps } from "@/parts/message";
import type { PageAnswer, PageQuestion } from "@/page-comments";
import { Comments, type Goal } from "@/screens/comment-list";
import { oneLine } from "@/screens/comment-parts";
import { useComments } from "@/screens/comments";
import type { Copy } from "@/copies";
import { Controls, useControls } from "@/screens/controls";
import { NoRoom, useKept, useMaking } from "@/screens/keeping";
import { useReading, type Reading } from "@/screens/reading";
import { offlineTag, tagOf, useVersions, Versions, whoOpens } from "@/screens/versions";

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
  /** The server did not answer a moment ago, so what the phone keeps opens first. */
  copyFirst?: boolean;
  /** The person has just published it. */
  published?: boolean;
  /** To everything that the phone keeps. */
  onCopies: () => void;
  /** To the library. */
  onBack: () => void;
  /** To where the person came from. */
  onLeave: () => void;
}

/** What an artifact shows of its server, by the server's names. Only the app's own page around it can answer that. */
const live = ["db", "user", "connectors"];

/** One artifact on the whole screen, with nothing of the app around it and one button over it. */
export function ArtifactPage({ library, slug, title, kind, version, goal, copyFirst, published, onCopies, onBack, onLeave }: Props) {
  const { previewAddress, isGone, sendFor, beginSave, openInBrowser, openLink, share, recents, copies } = useData(), [colors, setColors] = useState<Edges>();
  const { address, kept, online, version: chosen, shown, stopped, problem, reading } = useReading((signal, which) => previewAddress(library, slug, signal, which), signal => isGone(library, slug, signal), async () => {
    const copy = await copies.find(library, slug).catch(() => undefined), view = copy && copies.open(copy);
    return view && { copy, view };
  }, version, copyFirst);
  const there = shown && !stopped && !problem, { state, setState, back, touched } = useControls(there), open = state !== "rest", [list, setList] = useState(false), [said, setSaid] = useState<{ text: string; key: number; waits?: boolean; action?: MessageProps["action"] } | undefined>(() => published ? { text: t("Published"), key: 0, action: { label: t("Share"), onPress: () => share(title, `${library.baseUrl}/s/${encodeURIComponent(slug)}`) } } : undefined);
  const comments = useComments(library, slug, there ? address?.versionId : undefined), [talk, setTalk] = useState(false), /** They have chosen a place for a new comment. */ [writes, setWrites] = useState(false), [ask, setAsk] = useState<PageQuestion>(), /** The page goes to the place of this thread. */ [trip, setTrip] = useState<{ row: CommentThreadDetail; ask: PageQuestion }>(), [missed, setMissed] = useState<{ thread: string; text: string }>(), { height } = useWindowDimensions(), insets = useSafeAreaInsets(), [comes, setComes] = useState(goal !== undefined);
  /** This phone's web view is too old for the app's own page. */
  const [unable, setUnable] = useState(false);
  /** The page saves this file, from the question on. It has no `answer` once the person has given theirs. */
  const [asking, setAsking] = useState<{ name: string; size: number; answer?: (yes: boolean) => void }>();
  /** The person has opened something since then. The app does not hear when the system's own sheet or browser closes. */
  const opened = useRef(false);
  const { copy, size } = useKept(library, slug), [removing, setRemoving] = useState(false), [full, setFull] = useState(false);
  /** The person has read that this version is there on the server. */
  const [told, setTold] = useState<string>();
  /** The server is asked for another version. The page waits below, in case that does not open. */
  const [choosing, setChoosing] = useState(false), seen = shown && !choosing;
  const { answer, audience, doubt, again, look } = useVersions(library, slug, there ? address : undefined), known = answer?.ok ? answer.versions.find(({ id }) => id === address?.versionId) : undefined;
  // Without the page there is nothing to choose a version for. A new one has taken its place then, or comes.
  if (list && !there) setList(false);
  if (talk && !there) setTalk(false);
  if (comes && there && !talk) setTalk(true);
  if (trip && !there) setTrip(undefined);
  if (choosing && !there) setChoosing(false);
  const say = (text: string, waits?: boolean, action?: MessageProps["action"]) => setSaid(before => ({ text, key: (before?.key ?? 0) + 1, waits, action }));
  // The open copy is not the kept one any more: the person or the server has taken it away, or a newer one has come.
  const lost = kept && copy !== undefined && copy?.name !== kept.copy.name;
  useEffect(() => { if (lost) void reading.open(); }, [lost, reading]);
  // The plain link always opens the newest version, whatever that is by then. An older or the official one has its own.
  const named = (doubt || (known ? !known.current || known.official : chosen)) && address?.versionId, page = `/s/${encodeURIComponent(slug)}${named ? `?version=${encodeURIComponent(named)}` : ""}`;
  // The server offers a document as a download only if it could not make pages of it.
  const uses = kept?.copy.uses ?? address?.uses ?? [], unreadable = kind === "document" && uses.includes("downloads"), edges = seen && !unreadable ? colors : undefined;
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
    if (busy || !comments.place(target ? { ...target, filePath: file } : { kind: "document", schemaVersion: 1, filePath: file })) return false;
    setTalk(true);
    return true;
  };
  const write = () => { setState("rest"); setWrites(true); setTalk(true); };
  const missing = ({ space, originalVersion, thread: { id } }: CommentThreadDetail) => setMissed({ thread: id, text: originalVersion && space.versionId !== address?.versionId
    ? t("This part isn’t on the page any more. The comment was written on version {n}.", { n: originalVersion.number }) : t("This part isn’t on the page any more.") });
  const go = (row: CommentThreadDetail) => {
    const { anchor } = row.thread;
    setMissed(undefined);
    // In another version a place without its words could be anything.
    if (row.space.versionId !== address?.versionId && !carries(anchor)) return missing(row);
    setTrip({ row, ask: { find: anchor, covered: { top: insets.top + 60, bottom: 0 } } });
  };
  const went = ({ row: { thread }, row }: NonNullable<typeof trip>, answer: PageAnswer) => {
    if ("found" in answer && answer.found) return closeTalk();
    setTrip(undefined);
    if ("found" in answer) return answer.elsewhere ? setMissed({ thread: thread.id, text: t("This part is on another page: {file}", { file: oneLine(thread.anchor.filePath) }) }) : missing(row);
    if ("ended" in answer && answer.ended !== "seen") setMissed({ thread: thread.id, text: t("Couldn’t show this part.") });
  };
  const picked = (answer: PageAnswer) => {
    if (trip) return went(trip, answer);
    if ("place" in answer && comments.place(answer.place, true)) return write();
    setState("rest");
    if (!("ended" in answer && answer.ended === "by the page")) say(t("Couldn’t choose a place here"));
  };
  const closeTalk = () => { setTalk(false); setComes(false); setWrites(false); setMissed(undefined); };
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
    if (!framed && uses.some(name => live.includes(name))) say(kept ? t("Its live data needs a connection") : t("Its live data needs the browser"));
  };
  // A notification does not say it.
  const card = recents(library).opened.find(each => each.slug === slug), form = kind ?? card?.kind;
  const keep = async (id: string, number?: number, older?: boolean) => {
    const done = await copies.keep(library, { slug, title, kind: form as "single", cover: card?.cover, number }, id);
    if (done.ok) say(older && number !== undefined ? t("Version {n} kept offline", { n: number }) : t("Kept offline"));
    else if (done.reason === "room") setFull(true);
    else if (done.reason !== "stopped") say(t("Couldn’t keep this offline"));
  };
  const remove = (copy: Copy) => {
    try { copies.remove(copy); } catch { return say(t("Couldn’t remove the copy")); }
    say(t("Copy removed"), false, { label: t("Undo"), onPress: () => void keep(copy.version, copy.number, copy.version === known?.id && !known.current) });
  };
  const keeping: MenuItem[] = kept ? [...(online ? [{ title: t("Open from {name}", { name: library.name }), icon: "browser" as const, onPress: () => void reading.open() }] : []), { title: t("Remove offline copy"), icon: "offline-off", onPress: () => online ? remove(kept.copy) : setRemoving(true) }]
    : !address || copy === undefined || !form || unreadable ? []
      : size !== undefined ? [{ title: t("Keeping offline…"), icon: "offline", disabled: true, onPress() {} }]
        : copy?.version === address.versionId ? [{ title: t("Remove offline copy"), icon: "offline-off", onPress: () => remove(copy) }]
          : [{ title: t("Keep offline"), subtitle: copy?.number === undefined ? undefined : t("Your copy is v{n}", { n: copy.number }), icon: "offline", onPress: () => void keep(address.versionId, known?.number, known && !known.current) }];
  const making = useMaking(size, () => copies.stop(library.id, slug)), covered = list || talk;
  const news = said ? said.waits && covered ? undefined : { ...said, action: said.action && { ...said.action, onPress() { setSaid(undefined); said.action!.onPress(); } }, onDone: () => setSaid(undefined) }
    : covered || asking ? undefined
      : making ?? (online && told !== online ? { key: online, text: online === kept?.copy.version || chosen ? t("{name} can be reached again", { name: library.name }) : t("There’s a newer version"), action: { label: t("Open"), onPress: () => void reading.open() }, onDone: () => setTold(online) } : undefined);
  const latest = known && !known.current && answer?.ok ? answer.versions.find(({ current }) => current) : undefined;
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
    // Around the page too: one that moves with the finger measures wrongly on Android, and one that lies over the page takes its touches.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Screen edges={edges} onEscape={open ? back : onLeave}>
        <Bars edges={edges} />
        <Header title={title} hidden={!stopped} />
        {kept && <View className="flex-1" onTouchStart={touched}><ArtifactView copy={kept.view} onShow={show} onEdges={setColors} onStop={reading.stopped} onFail={why => void reading.failed(why)} onLink={link => void openLink(link)} /></View>}
        {address && (
          // Hears of a touch as the page does, and takes nothing from it.
          <View className="flex-1" onTouchStart={touched} accessibilityElementsHidden={choosing} importantForAccessibility={choosing ? "no-hide-descendants" : "auto"}>
            {unreadable ? <Unreadable key={address.versionId} title={title} onShow={reading.shown} onBrowser={() => openInBrowser(library.baseUrl, page)} />
              : <ArtifactView address={address.url} page={address.versionId} shared={shared} onShow={show} onEdges={setColors} onStop={reading.stopped}
                  onFail={why => void reading.failed(why)} onLink={link => { opened.current = true; openLink(link); }} ask={trip?.ask ?? (state === "pick" ? ask : undefined)} onAnswer={picked} onCompose={compose} onSave={save} onPublish={look} />}
          </View>
        )}
        {there && !choosing && <Controls library={library} slug={slug} title={title} page={page} edges={edges} tag={kept ? offlineTag(kept.copy.number) : tagOf(known)} offline={!!kept} keeping={keeping} audience={whoOpens(audience, recents(library).opened.some(each => each.slug === slug && each.own))}
          comments={comments} news={news} onLatest={latest && (() => void choose(latest))} covered={covered} state={state} setState={next => { opened.current = true; if (!open) setSaid(undefined); setState(next); }} onComments={() => setTalk(true)} onWhole={() => { comments.whole(); write(); }} onVersions={() => { if (answer?.ok === false) again(); setList(true); }} onLeave={onLeave} />}
        <Comments library={library} comments={comments} open={talk} goal={comes ? goal : undefined} onLeave={onLeave} onClose={() => { /* The system also says so after the app has closed them. */ if (talk) setTrip(undefined); closeTalk(); }} writes={writes} onGo={kept || unreadable ? undefined : go} missed={missed} onPick={kept || unreadable ? undefined : () => { closeTalk(); setTrip(undefined); setAsk({ covered: { top: insets.top + 120, bottom: 0.6 * height } }); setState("pick"); }} />
        <Versions library={library} answer={answer} shown={address?.versionId} open={list} onClose={() => setList(false)} onAgain={again} onChoose={version => void choose(version)} />
        <Alert open={asking?.answer !== undefined} title={t("Save this file?")} message={asking ? t("This artifact wants to save {name} ({size}).", { name: asking.name, size: fmtBytes(asking.size) }) : ""} action={t("Save")} onAction={() => asking?.answer?.(true)} onCancel={() => asking?.answer?.(false)} />
        <NoRoom open={full} onClose={() => setFull(false)} onCopies={onCopies} />
        {/* Without the server nothing brings it back. */}
        <Alert open={removing} title={t("Remove this offline copy?")} message={t("You need a connection to open this artifact again.")} action={t("Remove")} danger onCancel={() => setRemoving(false)} onAction={() => {
          setRemoving(false);
          if (!kept) return;
          try { copies.remove(kept.copy); onBack(); } catch { say(t("Couldn’t remove the copy")); }
        }} />
        {(choosing || !shown && !stopped) && <View className="absolute inset-0 bg-background"><Loading label={title} /></View>}
      </Screen>
    </GestureHandlerRootView>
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
    case "copy": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("This file can’t be shown here")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
    case "problem": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("The server had a problem. Try again in a moment.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
  }
}
