import { fmtBytes } from "@reslope/ui/upload/core/files";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";
import type { Copy } from "@/copies";
import type { Keepable } from "@/copying";
import { useData, versionOf, type Artifact, type Library } from "@/data";
import { t } from "@/i18n";
import { Alert } from "@/parts/alert";
import { Bubble } from "@/parts/bubble";
import { Message, type MessageProps } from "@/parts/message";
import { bytesText } from "@/size";

/** How much has come of a copy that is being made, in steps: each piece of a file counts. */
function useSize({ id }: Library, slug?: string) {
  const { copies } = useData();
  return useSyncExternalStore(copies.subscribe, () => { const size = slug && copies.making(id, slug) || undefined; return size && Math.floor(size / 100_000) * 100_000; });
}

/** What the phone keeps of an artifact: null is nothing, and nothing until the phone has looked. */
export function useKept(library: Library, slug: string) {
  const { copies } = useData(), turn = useSyncExternalStore(copies.subscribe, copies.turn), [copy, setCopy] = useState<Copy | null>();
  const size = useSize(library, slug);
  useEffect(() => {
    let here = true;
    copies.find(library, slug).then(found => { if (here) setCopy(found ?? null); }, () => {});
    return () => { here = false; };
  }, [copies, library, slug, turn]);
  return { copy, size };
}

/** What the phone keeps of these libraries, by library. Nothing until it has looked. */
export function useCopies(libraries: Library[]) {
  const { copies } = useData(), turn = useSyncExternalStore(copies.subscribe, copies.turn), [kept, setKept] = useState<{ library: Library; copies: Copy[] }[]>();
  const ids = libraries.map(({ id }) => id).join(" ");
  useEffect(() => {
    let here = true;
    Promise.all(libraries.map(async library => ({ library, copies: await copies.all(library) }))).then(found => { if (here) setKept(found); }, () => {});
    return () => { here = false; };
    // The list is a new one each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copies, ids, turn]);
  return kept;
}

/** How far a copy is, or another file, as news. Most are there before anybody could read this. */
export function useMaking(size: number | undefined, onStop: () => void, text = t("Keeping offline…")) {
  const [late, setLate] = useState(false), runs = size !== undefined;
  if (late && !runs) setLate(false);
  useEffect(() => {
    if (!runs) return;
    const timer = setTimeout(() => setLate(true), 500);
    return () => clearTimeout(timer);
  }, [runs]);
  return late && runs ? { key: "making", text, more: size ? fmtBytes(size) : undefined, action: { label: t("Cancel"), onPress: onStop }, stays: true, onDone() {} } : undefined;
}

function Making({ size, onStop }: { size: number; onStop: () => void }) {
  const news = useMaking(size, onStop), { text, more, action } = news ?? {};
  useEffect(() => { if (text) AccessibilityInfo.announceForAccessibility(text); }, [text]);
  return text && <Bubble text={more ? `${text} ${more}` : text} action={action} />;
}

/** Keeps a version, or else the newest one, with the number that the server has for it now. */
export function useKeep() {
  const { copies, readVersions } = useData();
  return async (library: Library, artifact: Keepable, version?: string, signal = new AbortController().signal) => {
    const answer = await readVersions(library, artifact.slug, signal), found = answer.ok ? answer.versions.find(({ id, current }) => version ? id === version : current) : undefined;
    if (signal.aborted) return { ok: false as const, reason: "stopped" as const };
    const number = found?.number ?? (version ? artifact.number : undefined);
    return { number, ...await copies.keep(library, { ...artifact, number }, version ?? found?.id) };
  };
}

export function NoRoom({ open, onClose, onCopies }: { open: boolean; onClose: () => void; onCopies: () => void }) {
  const { copies, offlineLimit } = useData();
  return <Alert open={open} title={t("No room for this copy")} message={t("Your copies take {used} of {limit}. Remove some, or free up space on this phone.", { used: bytesText(copies.used()), limit: bytesText(offlineLimit) })} cancel={t("Not now")} action={t("Show copies")} onCancel={onClose} onAction={() => { onClose(); onCopies(); }} />;
}

/** What the cards of a page get as `Kept`, what the page says of it at the bottom, and its question. */
export function useKeeping(library: Library, onCopies: () => void) {
  const { copies } = useData(), keepVersion = useKeep(), kept = useCopies([library])?.[0]?.copies;
  const [said, setSaid] = useState<{ text: string; key: number; action?: MessageProps["action"] }>(), [full, setFull] = useState(false);
  /** Those that have begun, the last one at the end. */
  const [begun, setBegun] = useState<{ slug: string; stop: AbortController }[]>([]), last = begun.at(-1), size = useSize(library, last?.slug);
  const say = (text: string, action?: MessageProps["action"]) => setSaid(before => ({ text, action, key: (before?.key ?? 0) + 1 }));
  const running = useRef(new Set<string>());
  const keep = async (what: Keepable, version?: string) => {
    const { slug } = what;
    if (running.current.has(slug) || copies.making(library.id, slug) !== undefined) return;
    const one = { slug, stop: new AbortController() };
    running.current.add(slug);
    setBegun(all => [...all, one]);
    setSaid(undefined);
    const done = await keepVersion(library, what, version, one.stop.signal);
    running.current.delete(slug);
    setBegun(all => all.filter(each => each !== one));
    if (done.ok) say(t("Kept offline"));
    else if (done.reason === "room") setFull(true);
    else if (done.reason !== "stopped") say(t("Couldn’t keep this offline"));
  };
  const cards = useMemo(() => ({
    copies: kept,
    onKeep: (artifact: Artifact) => void keep(artifact, versionOf(artifact)),
    onRemove(copy: Copy) {
      try { copies.remove(copy); } catch { return say(t("Couldn’t remove the copy")); }
      say(t("Copy removed"), { label: t("Undo"), onPress: () => void keep(copy, copy.version) });
    },
    // All of it uses only what stays the same for one library.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [kept]);
  return {
    cards,
    said: said ? <Message key={said.key} text={said.text} action={said.action} onDone={() => setSaid(undefined)} />
      : last && <Making key={last.slug} size={size ?? 0} onStop={() => { last.stop.abort(); copies.stop(library.id, last.slug); }} />,
    question: <NoRoom open={full} onClose={() => setFull(false)} onCopies={onCopies} />,
  };
}
