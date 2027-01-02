import { shortcutLabel, useShortcut } from "@/parts/shortcut-provider";
import type { CheckPin, Offset } from "@/pin-handoff";
import type { CommentComposerTarget, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import type { Pin } from "@reslope/ui/comments/core/overview";
import { savedFileName } from "@reslope/contracts/package-contract";
import { carries } from "@reslope/ui/comments/core/placement";
import { fmtBytes } from "@reslope/ui/upload/core/files";
import { NavigationBar } from "expo-navigation-bar";
import { Stack, useFocusEffect } from "expo-router";
import { useTheme } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Keyboard, Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollToTopGuard } from "react-native-screens/experimental";
import { useData, type Library, type Version } from "@/data";
import { onTop } from "@/from-browser";
import { t } from "@/i18n";
import { largestFile } from "@/one-file";
import { Alert } from "@/parts/alert";
import { ArtifactView, type Edges } from "@/parts/artifact-view";
import { useBusy } from "@/parts/busy";
import { Button } from "@/parts/button";
import type { Box } from "@/parts/group-shape";
import { Centered } from "@/parts/centered";
import { Behind, isDark } from "@/parts/contrast";
import { Header, useTopSpace } from "@/parts/header";
import { useKeyboardHeight } from "@/parts/keyboard";
import { Loading } from "@/parts/loading";
import type { MenuItem } from "@/parts/menu";
import type { MessageProps } from "@/parts/message";
import { usePanelWidth } from "@/parts/panel";
import { Holds, useSide } from "@/parts/side-sheet";
import type { PageAnswer, PageQuestion, Places } from "@/page-comments";
import { Comments, type Goal } from "@/screens/comment-list";
import { Left } from "@/screens/comment-drafts";
import { goesOn, useComments } from "@/screens/comments";
import type { Copy } from "@/copies";
import { Controls, useControls } from "@/screens/controls";
import { useLike } from "@/screens/likes";
import { NoRoom, useKept, useMaking } from "@/screens/keeping";
import { bytesText } from "@/size";
import { marksOf, PagePins, Shared, usePins } from "@/screens/page-pins";
import { Passcode } from "@/screens/passcode";
import { useReading, type Reading } from "@/screens/reading";
import { offlineTag, tagOf, useVersions, Versions, whoOpens } from "@/screens/versions";
import { artifactAt } from "@/web-address";

interface Props {
  library: Library;
  slug: string;
  /** Empty if the phone does not know it. */
  title: string;
  /** As the server names it: `document` for a file that it turns into pages. */
  kind?: string;
  /** Without it the newest one opens. */
  version?: string;
  /** A launcher opens only this immutable artifact, including on retries and offline. */
  shortcut?: { siteId: string; versionId: string };
  /** The comment that the person came for. The comments open there. */
  goal?: Goal;
  showComments?: boolean;
  /** The server did not answer a moment ago, so what the phone keeps opens first. */
  copyFirst?: boolean;
  /** The timestamp on the sidebar shortcut, used to reject snapshots of a different revision. */
  pin?: number;
  /** The person has just published it. */
  published?: boolean;
  /** To everything that the phone keeps. */
  onCopies: () => void;
  /** To the library. */
  onBack: () => void;
  /** To where the person came from. */
  onLeave: () => void;
}

/** The way to the place of a comment. */
interface Trip {
  row: CommentThreadDetail;
  /** The page looks for it. Without this a page is on its way, and is asked once it is there. */
  ask?: PageQuestion;
  /** The place is in this file, and the server is asked whether the open version has it. */
  file?: string;
  /** That file was opened for it. */
  arrived?: boolean;
}

/** What an artifact shows of its server, by the server's names. Only the app's own page around it can answer that. */
const live = ["db", "user", "connectors"];

/** Waits until the app is not behind another one any more, or for the end of the signal. Android opens nothing for an app that is not in front, and
    a message there would be over before anybody reads it. */
const inFront = (signal?: AbortSignal) => new Promise<void>(done => {
  if (AppState.currentState !== "background" || signal?.aborted) return done();
  const end = () => { remove(); done(); }, { remove } = AppState.addEventListener("change", now => { if (now === "active") end(); });
  signal?.addEventListener("abort", end);
});

/** One artifact below a bar, or on the whole screen with nothing of the app around it and one button over it. */
export function ArtifactPage({ library, slug, title: given, kind, version, goal, showComments, shortcut, copyFirst, pin, published, onCopies, onBack, onLeave }: Props) {
  const { previewAddress, findFile, isGone, commentServer, sendFor, beginSave, loadFile, openInBrowser, openLink, openLinked, readDetails, isUnlocked, share, recents, copies } = useData(), [colors, setColors] = useState<Edges>();
  const offer = useShortcut();
  // A notification does not say what it is, and a link not even its title.
  const card = recents(library).opened.find(each => each.slug === slug), knownTitle = given || card?.title, title = knownTitle ?? t("Artifact"), form = kind ?? card?.kind;
  // A shortcut leads to one artifact only, and at its address there may be another one now.
  const locked = goal?.link || shortcut ? undefined : async (signal: AbortSignal) => (await readDetails(library, slug, signal))?.passcode === true;
  const { address, kept, preview, online, version: chosen, moved, shown, stopped, problem, reading } = useReading(async (signal, which) => {
    const answer = await previewAddress(library, slug, signal, which);
    if (answer.ok && shortcut && (answer.address.artifactId !== shortcut.siteId || which.version && answer.address.versionId !== which.version)) {
      return { ok: false, reason: "missing" };
    }
    return answer;
  }, async (signal, shown) => {
    const link = shown ? goal?.link : undefined;
    // It may only show a newer version now.
    return await isGone(library, slug, signal, link && shown) && !(link && await goesOn(commentServer(library, slug, signal), link, shown!));
  }, locked, async why => {
    if (shortcut && why !== "unreachable") return;
    const copy = why === "pin" ? (await copies.pins(library).catch(() => [])).find(each => each.slug === slug && each.pin?.updatedAt === pin && each.pin?.version === version)
      : await copies.find(library, slug).catch(() => undefined);
    if (shortcut && copy && (copy.siteId ? copy.siteId !== shortcut.siteId : copy.version !== shortcut.versionId)) return;
    const view = copy && copies.open(copy);
    return view && { copy, view };
  }, version, copyFirst, pin !== undefined);
  const there = shown && !stopped && !problem, { state, setState, back, touched } = useControls(there), open = state !== "rest", [list, setList] = useState(false), [said, setSaid] = useState<{ text: string; key: number; waits?: boolean; action?: MessageProps["action"] } | undefined>(() => published ? { text: t("Published"), key: 0, action: { label: t("Share"), onPress: () => share(title, `${library.baseUrl}/s/${encodeURIComponent(slug)}`) } } : undefined);
  const /** The version in which the comments of the link are open, until the person chooses another one. */ [at, setAt] = useState(version), [barred, setBarred] = useState(false), /** The link that let the person in has ended. */ ended = problem === "missing" && at !== undefined && goal?.link !== undefined, /** It goes on in the newest version, if it opens that one. Its discussion does not come back after another version: what the person writes would go to other readers than they think. */ stays = !moved || chosen === undefined && !barred, link = ended || address && stays ? goal?.link : undefined, comments = useComments(library, slug, ended ? at : there ? address?.versionId : undefined, link), [talk, setTalk] = useState(false), /** They have chosen a place for a new comment. */ [writes, setWrites] = useState(false), [trip, setTrip] = useState<Trip>(), [missed, setMissed] = useState<{ thread: string; text: string; action?: MessageProps["action"] }>(), /** The file that a comment led to, in place of the first page. */ [file, setFile] = useState<{ path: string; version: string; turn: number }>(), { width, height } = useWindowDimensions(), insets = useSafeAreaInsets(), { side, hold } = useSide(), beside = usePanelWidth(), /** Once the phone has turned, other parts of the page are covered. */ ask = useMemo((): PageQuestion => ({ covered: { top: insets.top + 120, bottom: side ? 0 : 0.6 * height } }), [insets.top, height, side]), [comes, setComes] = useState(goal !== undefined || Boolean(showComments));
  const [alone, setAlone] = useState(false);
  /** This phone's web view is too old for the app's own page. */
  const [unable, setUnable] = useState(false);
  /** The page saves this file, from the question on. It has no `answer` once the person has given theirs. One without a size comes from the server, and `got` is how much has come. */
  const [asking, setAsking] = useState<{ name: string; size?: number; got?: number; answer?: (yes: boolean) => void }>();
  /** Ends the file from the server: another version, a page that is gone, and another screen or none in place of this one. */
  const loads = useRef<AbortController>(undefined), endLoad = () => loads.current?.abort(), /** A page under another screen can still offer a file while VoiceOver or TalkBack is on. */ front = useRef(false);
  /** The server is asked about the artifact that a link names, and the comment that has the link. Whatever opens here or takes this page away ends that. */
  const asks = useRef<AbortController>(undefined), [leads, setLeads] = useState<{ row?: CommentThreadDetail }>(), endAsk = () => { asks.current?.abort(); asks.current = undefined; setLeads(undefined); };
  /** Questions about such a file that came within a second of the answer before, and when that was. */
  const quick = useRef({ count: 0, at: 0 });
  /** The person has opened something since then. The app does not hear when the system's own sheet or browser closes. */
  const opened = useRef(false);
  const { copy, size } = useKept(library, slug), [removing, setRemoving] = useState(false), [full, setFull] = useState(false);
  /** The person has read that this version is there on the server. */
  const [told, setTold] = useState<string>();
  /** The server is asked for another version. The page waits below, in case that does not open. */
  const [choosing, setChoosing] = useState(false), seen = shown && !choosing, /** What the person goes on with once its version is there, until they close the comments. Without a draft it is whatever the newest version takes by itself. */ [next, setNext] = useState<Draft | "newest">();
  const { answer, audience, doubt, again, recheck, look } = useVersions(library, slug, there ? address : undefined), known = answer?.ok ? answer.versions.find(({ id }) => id === address?.versionId) : undefined;
  /** The person may not open this version by themselves, or the server has not said so yet. The link that lets them in can end at any time. */
  const guest = link && !known ? goal?.page ?? "/" : undefined;
  if (address && at !== (link && address.versionId)) setAt(link && address.versionId);
  useEffect(() => { if (ended) comments.refuse(); }, [ended, comments]);
  // Then the page may be gone too.
  const refused = useSyncExternalStore(comments.subscribe, () => link !== undefined && comments.now().canRead === false);
  useEffect(() => { if (refused) void reading.look(); }, [refused, reading]);
  // Its copy may have to go too, which only the server's own word about the whole artifact decides.
  const left = (problem === "missing" || problem === "passcode") && Boolean(copy || pin !== undefined);
  useEffect(() => { if (left) void isGone(library, slug, new AbortController().signal); }, [left, isGone, library, slug]);
  /** The server has just refused what it lets everybody do who may open the artifact by themselves. A link can still show the page. */
  const checkAccess = () => { recheck(); void reading.look(); };
  // The link never opened this version, so these are the artifact's own comments.
  const strange = useSyncExternalStore(comments.subscribe, () => link !== undefined && comments.now().barred === true);
  if (strange && moved && !barred) setBarred(true);
  // Without the page there is nothing to choose a version for. A new one has taken its place then, or comes.
  if (list && !there) setList(false);
  if (talk && !there) setTalk(false);
  // Over a copy they would wait for a server that is not there.
  if (comes && there && address && !talk) setTalk(true);
  const arrives = there && next !== undefined && (next === "newest" || next.scope.versionId === address?.versionId);
  if (arrives && !talk) setTalk(true);
  // Without a question it waits for the page of another version.
  if (trip && !there && (trip.ask || trip.file !== undefined || stopped || !address)) setTrip(undefined);
  if (file && file.version !== address?.versionId) setFile(undefined);
  if (choosing && !there) setChoosing(false);
  const say = (text: string, waits?: boolean, action?: MessageProps["action"]) => setSaid(before => ({ text, key: (before?.key ?? 0) + 1, waits, action }));
  const like = useLike(library, slug, { there: there && address !== undefined, offline: kept !== undefined, say });
  // The open copy is not the kept one any more: the person or the server has taken it away, or a newer one has come.
  const lost = kept && !kept.copy.pin && copy !== undefined && copy?.name !== kept.copy.name;
  useEffect(() => { if (lost) void reading.open(); }, [lost, reading]);
  // The plain link always opens the newest version, whatever that is by then. An older or the official one has its own.
  const named = (doubt || (known ? !known.current || known.official : chosen)) && address?.versionId, page = `/s/${encodeURIComponent(slug)}${named ? `?version=${encodeURIComponent(named)}` : ""}`;
  // The server offers a document as a download only if it could not make pages of it.
  const uses = kept?.copy.uses ?? address?.uses ?? [], unreadable = form === "document" && uses.includes("downloads"), edges = seen && !unreadable ? colors : undefined;
  // Without the app's page around it an artifact gets nothing that it uses. It is then a page like any other.
  const framed = !unable && uses.length > 0 && !uses.includes("preview-frame");
  const shared = address && framed ? { baseUrl: library.baseUrl, slug, binding: address.binding, send: sendFor(library), onUnable: () => setUnable(true) } : undefined;
  // Without them the person sees the page alone. While they choose a place, a tap has to reach it.
  const { pins, selected } = usePins(comments, there && !choosing && !asking && !kept && !unreadable && (framed || !uses.some(name => live.includes(name))) && state !== "pick" && (open || list || talk), talk), marks = useMemo(() => marksOf(pins), [pins]);
  const [places, setPlaces] = useState<Places>(), /** Where the page and the controls are on the screen. */ [frame, setFrame] = useState<Box>(), [boxes, setBoxes] = useState<Box[]>([]), /** Several comments share the pin that the person has tapped. */ [whose, setWhose] = useState<{ pins: Pin[]; at: { x: number; y: number } }>(), nobody = () => setWhose(undefined);
  if (whose && !pins) setWhose(undefined);
  /** Opens another version, or says why not. `draft`: the person goes on with it there. */
  const turn = async (id?: string, draft?: typeof next) => {
    setChoosing(true);
    const refused = await reading.choose(id);
    if (refused) {
      setChoosing(false);
      setTrip(undefined);
      if (refused.reason === "missing") checkAccess();
    } else if (draft) {
      closeTalk();
      setNext(draft);
    }
    return refused ?? undefined;
  };
  /** A link shows no other version than this. */
  const visit = async (draft: Draft) => link ? { reason: "missing" as const } : turn(draft.scope.versionId, draft);
  const choose = async ({ id, number: n }: Pick<Version, "id" | "number">) => {
    setList(false);
    if (id !== address?.versionId && await turn(id)) say(n === undefined ? t("Couldn’t open that version") : t("Couldn’t open version {n}", { n }));
  };
  /** One thing at a time: nothing opens over what the person has opened meanwhile. */
  const busy = !there || choosing || open || list || talk || asking;
  const compose = (file: string, target?: CommentComposerTarget) => {
    if (busy || !comments.place(target ? { ...target, filePath: file } : { kind: "document", schemaVersion: 1, filePath: file })) return false;
    setTalk(true);
    return true;
  };
  // Its place brings its text with it.
  useEffect(() => { if (arrives && next !== "newest") comments.place(next.anchor!); }, [comments, arrives, next]);
  const write = () => { setState("rest"); setWrites(true); setTalk(true); };
  const closeTalk = () => { setTalk(false); setComes(false); setWrites(false); setMissed(undefined); setNext(undefined); };
  const isHere = (to: string, version?: string) => to === slug && (version ? version === (address?.versionId ?? kept?.copy.version) : known ? known.current : !chosen);
  /** A link of the page or of a comment. Another artifact that this person can read here opens over this one, and anything else in the browser over the app. */
  const follow = async (link: string, row?: CommentThreadDetail) => {
    if (asks.current) return;
    const to = artifactAt(library.baseUrl, link);
    if (to && isHere(to.slug, to.version)) return closeTalk();
    opened.current = true;
    if (!to) return openLink(link);
    // A second tap can still reach this page while the other one slides in.
    if (!front.current) return;
    const { signal } = asks.current = new AbortController();
    setLeads({ row });
    const details = await readDetails(library, to.slug, signal, to.version);
    if (signal.aborted) return;
    endAsk();
    // The browser has a way on: another account, or a word about the version.
    if (!details?.card && !details?.passcode) return openLink(link);
    closeTalk();
    openLinked(library, details.card ?? { slug: to.slug, title: "" }, to.version);
  };
  /** Beside the place if the comments are open, and over the page if not. */
  const tell = ({ thread: { id } }: CommentThreadDetail, text: string, action?: MessageProps["action"]) => talk ? setMissed({ thread: id, text, action }) : say(text);
  const openPin = (pin: Pin) => {
    nobody();
    setState("rest");
    setList(false);
    setTrip(undefined);
    setMissed(undefined);
    if (pin.draft) setWrites(true);
    comments.openPin(pin);
    setTalk(true);
  };
  const missing = (row: CommentThreadDetail) => {
    const { space, originalVersion: from } = row;
    if (!from || space.versionId === address?.versionId) return tell(row, t("This part isn’t on the page any more."));
    const { number: n, preview } = from;
    tell(row, t("This part isn’t on the page any more. The comment was written on version {n}.", { n }), preview ? { label: t("Open version {n}", { n }), onPress() {
      closeTalk();
      setTrip({ row });
      void choose({ id: space.versionId, number: n });
    } } : undefined);
  };
  const aim = (row: CommentThreadDetail, more?: Partial<Trip>) => setTrip({ row, ask: { find: row.thread.anchor, covered: { top: insets.top + 60, bottom: 0 } }, ...more });
  const go = (row: CommentThreadDetail) => {
    if (choosing) return;
    setMissed(undefined);
    // In another version a place without its words could be anything.
    if (row.space.versionId !== address?.versionId && !carries(row.thread.anchor)) return missing(row);
    aim(row);
  };
  const went = ({ row, arrived }: Trip, answer: PageAnswer) => {
    if ("found" in answer && answer.found) return side ? undefined : closeTalk();
    setTrip(undefined);
    if ("found" in answer) {
      if (!answer.elsewhere || arrived) return missing(row);
      if (talk) tell(row, t("Loading…"));
      setTrip({ row, file: row.thread.anchor.filePath });
    } else if ("ended" in answer && answer.ended !== "seen") tell(row, t("Couldn’t show this part."));
  };
  const search = trip?.file === undefined ? undefined : trip;
  const searched = useEffectEvent(({ row, file: path }: Trip, has?: boolean) => {
    setTrip(undefined);
    if (!address || path === undefined) return;
    if (!has) return has === false ? missing(row) : tell(row, t("Couldn’t show this part."));
    setFile(before => ({ path, version: address.versionId, turn: (before?.turn ?? 0) + 1 }));
    setTrip({ row, arrived: true });
  });
  const find = useEffectEvent((path: string, signal: AbortSignal) => address ? findFile(library, address, path, signal) : undefined);
  useEffect(() => {
    if (search?.file === undefined) return;
    const stop = new AbortController();
    void find(search.file, stop.signal)?.then(has => { if (!stop.signal.aborted) searched(search, has); });
    return () => stop.abort();
  }, [search]);
  const picked = (answer: PageAnswer) => {
    if (trip) return went(trip, answer);
    if ("place" in answer && comments.place(answer.place, true)) return write();
    setState("rest");
    if (!("ended" in answer && answer.ended === "by the page")) say(t("Couldn’t choose a place here"));
  };
  const agree = async (file: { name: string; size?: number }, signal: AbortSignal) => {
    const agreed = await new Promise<boolean>(answer => {
      signal.addEventListener("abort", () => answer(false));
      setAsking({ ...file, answer });
    });
    setAsking(undefined);
    return agreed;
  };
  const save = async (name: string, size: number, signal: AbortSignal) => {
    if (busy || !await agree({ name, size }, signal)) return;
    const file = beginSave(name), end = () => setAsking(undefined);
    opened.current = false;
    setAsking({ name, size });
    return {
      add: file.add,
      async keep() {
        if (opened.current || AppState.currentState === "background") {
          // The page hears it at once.
          void inFront().then(() => say(t("The file wasn’t saved"), true));
          throw new Error("The system's sheet would open over something else");
        }
        const kept = await file.keep();
        end();
        return kept;
      },
      drop() { end(); file.drop(); },
    };
  };
  /** Of an uploaded folder. Nothing is loaded before the person has agreed, and only the path comes from the page. */
  const saveFile = async (path: string) => {
    // As with the page's own dialogs, none any more after the fifth: VoiceOver and TalkBack need no tap for one, and a person could never leave the page.
    if (busy || !address || !front.current || quick.current.count >= 5) return;
    quick.current.count = Date.now() - quick.current.at < 1000 ? quick.current.count + 1 : 1;
    const { signal } = loads.current = new AbortController(), name = savedFileName(path), agreed = await agree({ name }, signal);
    quick.current.at = Date.now();
    if (!agreed) return;
    opened.current = false;
    setAsking({ name, got: 0 });
    const got = await loadFile(library, { slug, version: address.versionId, path }, signal, size => {
      const step = Math.floor(size / 500_000) * 500_000;
      setAsking(before => before?.got === undefined || before.got === step ? before : { ...before, got: step });
    });
    await inFront(signal);
    if (got.ok && (signal.aborted || opened.current)) {
      got.file.drop();
      if (!signal.aborted) say(t("The file wasn’t saved"), true);
    } else if (got.ok) {
      // It has come, so the message goes before the system asks where to.
      setAsking({ name });
      await got.file.keep().catch(() => say(t("Couldn’t save this file"), true));
    }
    else if (got.reason === "large") say(t("Files over {size} can’t be saved in the app", { size: bytesText(largestFile) }), true, { label: t("Open in browser"), onPress: () => openInBrowser(library.baseUrl, page) });
    else if (got.reason === "missing") say(t("This file isn’t on the server, or isn’t shared with you"), true);
    else if (got.reason === "unreachable") say(t("The file wasn’t saved. {name} can’t be reached.", { name: library.name }), true);
    else if (got.reason === "problem") say(t("Couldn’t save this file"), true);
    setAsking(undefined);
  };
  useEffect(() => endLoad, [address?.versionId, there]);
  const shows = useRef<Parameters<typeof onTop>[0]>(undefined);
  useEffect(() => { shows.current = (id, to, version) => id === library.id && address !== undefined && isHere(to, version); });
  useFocusEffect(useCallback(() => {
    front.current = true;
    const leave = onTop((...what) => shows.current!(...what));
    const { remove } = AppState.addEventListener("change", now => { if (now === "background") endAsk(); });
    return () => { front.current = false; leave(); remove(); endLoad(); endAsk(); };
  }, []));
  const asked = asking?.answer !== undefined;
  // Another page above this one would end the download.
  useBusy(asking !== undefined);
  useEffect(() => endAsk, [there, open, list, talk, choosing, asked]);
  const checkPinRef = useRef<CheckPin["current"]>(undefined);
  const finishShowing = () => {
    reading.shown();
    if (trip && !trip.ask) aim(trip.row, { arrived: trip.arrived });
    if (!framed && uses.some(name => live.includes(name))) say(kept ? t("Its live data needs a connection") : t("Its live data needs the browser"));
  };
  const show = (restore: (offset: Offset) => void) => {
    if (preview && checkPinRef.current) {
      checkPinRef.current(offset => {
        if (reading.now().preview !== preview || reading.now().address !== address) return;
        if (!offset) return reading.stay();
        if (offset[0] || offset[1]) restore(offset);
        finishShowing();
      });
      return;
    }
    finishShowing();
  };
  const keep = async (id: string, number?: number, older?: boolean) => {
    const done = await copies.keep(library, { slug, title, kind: form as "single", cover: card?.cover, number }, id);
    if (done.ok) say(older && number !== undefined ? t("Version {n} kept offline", { n: number }) : t("Kept offline"));
    else if (done.reason === "room") setFull(true);
    else if (done.reason !== "stopped") say(t("Couldn’t keep this offline"));
    if (!done.ok && done.reason === "missing") checkAccess();
  };
  const remove = (copy: Copy) => {
    try { copies.remove(copy); } catch { return say(t("Couldn’t remove the copy")); }
    say(t("Copy removed"), false, { label: t("Undo"), onPress: () => void keep(copy.version, copy.number, copy.version === known?.id && !known.current) });
  };
  const keeping: MenuItem[] = kept ? [...(online ? [{ title: t("Open from {name}", { name: library.name }), icon: "browser" as const, onPress: () => void reading.open() }] : []), ...kept.copy.pin ? [] : [{ title: t("Remove offline copy"), icon: "offline-off" as const, onPress: () => online ? remove(kept.copy) : setRemoving(true) }]]
    : !address || guest || copy === undefined || !form || unreadable ? []
      : size !== undefined ? [{ title: t("Keeping offline…"), icon: "offline", disabled: true, onPress() {} }]
        : copy?.version === address.versionId ? [{ title: t("Remove offline copy"), icon: "offline-off", onPress: () => remove(copy) }]
          : isUnlocked(library, slug) ? [] : [{ title: t("Keep offline"), subtitle: copy?.number === undefined ? undefined : t("Your copy is v{n}", { n: copy.number }), icon: "offline", onPress: () => void keep(address.versionId, known?.number, known && !known.current) }];
  if (offer && address && !guest) keeping.push({ title: shortcutLabel(), icon: "external", onPress: () => offer({ library, slug, title, siteId: address.artifactId }) });
  const making = useMaking(size, () => copies.stop(library.id, slug)), loading = useMaking(asking?.got, endLoad, t("Downloading…")), going = useMaking(leads && 0, endAsk, t("Loading…")), covered = list || talk, panel = side && covered ? beside : undefined;
  // A phone that is turned back has its new size at once, and the app hears of that and of the room beside the notch or a panel later, one by one. The page never gets that
  // narrow: an upright iPhone has no room at its sides. A narrow Android window can have the buttons there.
  const whole = { width: "100%", alignSelf: "center", minWidth: width < height && Platform.OS === "ios" ? width : Math.min(width, height, width - insets.left - (panel ?? insets.right)) } as const;
  const news = said ? said.waits && covered ? undefined : { ...said, action: said.action && { ...said.action, onPress() { setSaid(undefined); said.action!.onPress(); } }, onDone: () => setSaid(undefined) }
    : covered ? undefined : asking ? loading
      : going ?? making ?? (online && told !== online ? { key: online, text: online !== kept?.copy.version && !chosen ? t("There’s a newer version") : kept?.copy.pin ? t("Live page available") : t("{name} can be reached again", { name: library.name }), action: { label: t("Open"), onPress: () => void reading.open() }, onDone: () => setTold(online) } : undefined);
  const latest = known && !known.current && answer?.ok ? answer.versions.find(({ current }) => current) : undefined;
  if (problem) {
    return (
      <View className="flex-1 bg-background" style={{ paddingLeft: insets.left, paddingRight: insets.right }}>
        <Bars />
        <Header title={shortcut || problem === "missing" ? "" : problem === "passcode" ? knownTitle ?? t("This artifact") : title} />
        {shortcut && problem === "missing"
          ? <Centered icon="missing" title={t("Can’t open shortcut")} text={t("This artifact may have been removed or your access may have changed.")}>
            <Button label={t("Back to library")} onPress={onBack} />
          </Centered>
          : problem === "passcode" ? <Passcode library={library} slug={slug} onOpen={() => void reading.open()} /> : <Unopened problem={problem} library={library} onBack={onBack} onOpen={() => void reading.open()} />}
        {ended && <Left comments={comments} />}
      </View>
    );
  }
  return (
    // Around the page too: one that moves with the finger measures wrongly on Android, and one that lies over the page takes its touches.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Screen edges={edges} panel={panel} onEscape={open ? back : panel === undefined ? onLeave : () => { setList(false); setTrip(undefined); closeTalk(); }}>
        <Bars edges={edges} />
        {(!there || choosing || alone || state === "pick") && <Header title={title} solid hidden={!stopped && (alone || state === "pick")} />}
        {(kept || preview) && <View className="flex-1" style={preview ? { ...StyleSheet.absoluteFill, zIndex: 1 } : whole}
          onTouchStart={touched}>
          <ArtifactView checkPinRef={preview ? checkPinRef : undefined} copy={(kept ?? preview)!.view} onShow={preview ? () => {} : show} onEdges={setColors}
            onStop={preview ? reading.noPreview : reading.stopped} onFail={why => preview ? reading.noPreview() : void reading.failed(why)} onLink={link => void follow(link)} />
        </View>}
        {address && (
          // Hears of a touch as the page does, and takes nothing from it.
          <View className="flex-1" style={whole} onTouchStart={touched} onLayout={({ nativeEvent: { layout } }) => setFrame(layout)} accessibilityElementsHidden={choosing || !!preview} importantForAccessibility={choosing || preview ? "no-hide-descendants" : "auto"}>
            {unreadable ? <Unreadable key={address.versionId} title={title} onShow={reading.shown} onBrowser={() => openInBrowser(library.baseUrl, page)} />
              : <ArtifactView key={file?.turn} file={file?.path} address={address.url} page={address.versionId} shared={shared} onShow={show} onEdges={setColors} onStop={reading.stopped}
                  onFail={why => void reading.failed(why)} onLink={link => void follow(link)} ask={trip?.ask ?? (state === "pick" ? ask : undefined)} onAnswer={picked} onCompose={compose} onSave={save} onFile={path => void saveFile(path)} onPublish={look} pins={marks} onPins={setPlaces} />}
          </View>
        )}
        {/* Since iOS 27 a tap where a header would be sends the page to its start, also one on a button. Not around the page itself: a tap on the clock still does that.
            VoiceOver leaves out what is beside a modal view, and beside the page is only this one. */}
        <ScrollToTopGuard pointerEvents="box-none" style={StyleSheet.absoluteFill} accessibilityViewIsModal={whose !== undefined}>
          {/* Not in the view above: a touch on a pin is none on the page. */}
          {address && frame && <PagePins pins={pins ?? []} places={places} frame={frame} boxes={boxes} how={state === "pick" ? "rest" : state} selected={selected} unread={comments.unread} onChoose={(those, at) => {
            if (those.length === 1) return openPin(those[0]!);
            // It would cover the list. What is written stays.
            Keyboard.dismiss();
            setWhose({ pins: those, at });
          }} />}
          {there && !choosing && <Controls full={alone} onFull={setAlone} library={library} slug={slug} title={title} page={page} edges={edges} tag={kept ? offlineTag(kept.copy.number) : tagOf(known)} offline={!!kept} like={like} keeping={keeping} audience={whoOpens(audience, recents(library).opened.some(each => each.slug === slug && each.own))}
            comments={comments} news={news} onLatest={latest && (() => void choose(latest))} panel={panel} covered={covered && !side} onBoxes={setBoxes} state={state} setState={next => { opened.current = true; if (!open) setSaid(undefined); setState(next); }} onComments={() => { setTrip(undefined); setTalk(true); }} onWhole={() => { comments.whole(); write(); }} onVersions={() => { if (answer?.ok === false) again(); setList(true); }} onLeave={onLeave} guest={guest} />}
          {whose && <Shared {...whose} right={panel ?? insets.right} onChoose={openPin} onClose={nobody} />}
          <Holds value={hold}><Comments library={library} comments={comments} open={talk} side={side} goal={comes ? goal : undefined} onLeave={onLeave} onClose={() => { /* The system also says so after the app has closed them. */ if (talk) setTrip(undefined); else if (next) return; closeTalk(); }} writes={writes} onGo={kept || unreadable ? undefined : go} missed={leads?.row && going ? { thread: leads.row.thread.id, ...going } : missed} onLink={follow} onVisit={visit} onNewest={() => turn(undefined, "newest")} onPick={kept || unreadable ? undefined : () => { closeTalk(); setTrip(undefined); setState("pick"); }} /></Holds>
          <Versions library={library} answer={answer} shown={address?.versionId} open={list} side={side} onClose={() => setList(false)} onAgain={again} onChoose={version => void choose(version)} />
        </ScrollToTopGuard>
        <Alert open={asking?.answer !== undefined} title={asking && asking.size === undefined ? t("Download file?") : t("Save this file?")} message={!asking ? "" : asking.size === undefined ? t("This artifact wants to save {filename}.", { filename: asking.name }) : t("This artifact wants to save {name} ({size}).", { name: asking.name, size: fmtBytes(asking.size) })} action={asking && asking.size === undefined ? t("Download") : t("Save")} onAction={() => asking?.answer?.(true)} onCancel={() => asking?.answer?.(false)} />
        <NoRoom open={full} onClose={() => setFull(false)} onCopies={onCopies} />
        {/* Without the server nothing brings it back. */}
        <Alert open={removing} title={t("Remove this offline copy?")} message={t("You need a connection to open this artifact again.")} action={t("Remove")} danger onCancel={() => setRemoving(false)} onAction={() => {
          setRemoving(false);
          if (!kept) return;
          try { copies.remove(kept.copy); onBack(); } catch { say(t("Couldn’t remove the copy")); }
        }} />
        {(choosing || !shown && !stopped && !preview) && <View className="absolute inset-0 bg-background"><Loading label={title} /></View>}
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
  // Android's three buttons are at the side of a turned phone, nearly always the right one.
  const { dark } = useTheme(), { left, right, bottom } = useSafeAreaInsets(), [clock, buttons] = [edges?.top, (left || right) && !bottom ? (right ? edges?.right : edges?.left) || edges?.top : edges?.bottom].map(color => (color ? isDark(color) : dark) ? "light" as const : "dark" as const);
  // Each screen of an iPhone has its own clock.
  return Platform.OS === "ios" ? <Stack.Screen options={{ statusBarStyle: clock }} /> : <><StatusBar style={clock} /><NavigationBar style={buttons} /></>;
}

/** An iPhone's web view fills the screen: the system keeps the start of the page below the clock and puts its color around it.
    Android's does not know how, so there the page has the screen below the clock and above the three buttons, if there are any,
    and the app continues its colors. It ends above the keyboard too, which would hide the field that the person types in.
    On a turned phone it ends at the notch on both systems, and beside it is the color of that side of it. A `panel` at the right side takes
    that much of it, and then it ends above the keyboard on an iPhone too, so that a slide stays whole. */
function Screen({ edges, panel, onEscape, children }: { edges?: Edges; panel?: number; onEscape: () => void; children: ReactNode }) {
  const top = useTopSpace(), { left, right, bottom } = useSafeAreaInsets(), keyboard = useKeyboardHeight(panel !== undefined);
  const sides = { paddingLeft: left, paddingRight: panel ?? right, ...((left || right) && edges && { backgroundColor: edges.top }) };
  /** On Android the buttons are beyond the panel. On an iPhone it goes to the edge. */
  const strips = edges && ([["left", left], ["right", panel !== undefined && Platform.OS === "ios" ? 0 : right]] as const).map(([side, width]) => width > 0 && <View key={side} testID={`beside-${side}`} className="absolute bottom-0" style={{ top: Platform.OS === "ios" ? 0 : top, [side]: 0, width, backgroundColor: edges[side] || edges.top }} />);
  // VoiceOver's gesture for back has to work from inside the page too, where nothing else hears it. If this view may collapse, the
  // system gets the page beside it and not in it.
  if (Platform.OS === "ios") return <View className="flex-1 bg-background" style={{ ...sides, ...(panel !== undefined && keyboard > 0 && { paddingBottom: keyboard }) }} collapsable={false} onAccessibilityEscape={onEscape}>{strips}{children}</View>;
  // The line that stands for gestures needs less, and a page may run under that.
  const height = bottom > 40 ? bottom : 0;
  return (
    <View className="flex-1 bg-background" style={{ ...sides, paddingTop: top, paddingBottom: keyboard ? keyboard + bottom : height, ...(edges && { backgroundColor: edges.top }) }}>
      {strips}
      <Behind value={edges?.top}>{children}</Behind>
      <View className="absolute inset-x-0 bottom-0" style={{ height, backgroundColor: edges?.bottom }} />
    </View>
  );
}

function Unopened({ problem, library: { name, email, person }, onBack, onOpen }: { problem: Exclude<Reading["problem"], undefined | "passcode">; library: Library; onBack: () => void; onOpen: () => void }) {
  switch (problem) {
    case "missing": return <Centered icon="missing" title={t("This artifact isn’t here")} text={t("It was deleted, or it isn’t shared with {email}.", { email: email || person })}><Button label={t("Back to the library")} onPress={onBack} /></Centered>;
    case "deadlink": return <Centered icon="missing" title={t("This page isn’t here")} text={t("A link in this artifact leads to a page that doesn’t exist.")}><Button label={t("Go to the first page")} onPress={onOpen} /></Centered>;
    case "unreachable": return <Centered icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
    case "copy": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("This file can’t be shown here")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
    case "problem": return <Centered kind="problem" icon="problem" title={t("This artifact didn’t open")} text={t("The server had a problem. Try again in a moment.")}><Button label={t("Try again")} onPress={onOpen} /></Centered>;
  }
}
