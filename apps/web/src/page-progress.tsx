import { Progress } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useNavigation } from "react-router";

/** With a quick server the next page is there before this time, and a line would only flicker. */
const PATIENCE = 300;
/** The next page may have to wait for something too. Then the same line goes on. */
const BREATH = 50;
/** A file that the browser downloads instead of showing never says that it is there. */
const LIMIT = 30_000;

const artifacts = new Set<object>();
const listeners = new Set<() => void>();
const follow = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Keeps the line while the reader waits for its artifact. */
export function useArtifactOnItsWay(waits: boolean) {
  useLayoutEffect(() => {
    if (!waits) return;
    const artifact = {}, tell = () => { listeners.forEach(listener => listener()); };
    const end = () => { clearTimeout(timer); artifacts.delete(artifact); tell(); };
    const timer = setTimeout(end, LIMIT);
    artifacts.add(artifact);
    tell();
    return end;
  }, [waits]);
}

/** Says that the next page or its artifact is on its way, over what is still shown. */
export function PageProgress() {
  const { t } = useUi();
  const artifact = useSyncExternalStore(follow, () => artifacts.size > 0, () => false);
  const waits = useNavigation().state !== "idle" || artifact;
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => { setLate(waits); }, waits ? PATIENCE : BREATH);
    return () => clearTimeout(timer);
  }, [waits]);
  return <div role="status" className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-(--layer-toast)">
    {late && <><span className="sr-only">{t("Loading…")}</span><Progress label={t("Loading…")} /></>}
  </div>;
}
