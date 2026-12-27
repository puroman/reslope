import { fmtBytes } from "@reslope/ui/upload/core/files";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";
import type { Copy } from "@/copies";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Bubble } from "@/parts/bubble";

/** What the phone keeps of an artifact: null is nothing, and nothing until the phone has looked. */
export function useKept(library: Library, slug: string) {
  const { copies } = useData(), turn = useSyncExternalStore(copies.subscribe, copies.turn), [copy, setCopy] = useState<Copy | null>();
  // In steps, as each piece of a file counts.
  const size = useSyncExternalStore(copies.subscribe, () => { const size = copies.making(library.id, slug); return size && Math.floor(size / 100_000) * 100_000; });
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

/** How far a copy is. Most are there before anybody could read this. */
export function Making({ size, onStop }: { size: number; onStop: () => void }) {
  const [late, setLate] = useState(false), text = t("Keeping offline…");
  useEffect(() => {
    const timer = setTimeout(() => { setLate(true); AccessibilityInfo.announceForAccessibility(text); }, 500);
    return () => clearTimeout(timer);
  }, [text]);
  return late && <Bubble text={size ? `${text} ${fmtBytes(size)}` : text} action={{ label: t("Cancel"), onPress: onStop }} />;
}
