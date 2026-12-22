import { useEffect, useEffectEvent, useRef } from "react";

export const ARTIFACT_REFRESH_EVENT = "reslope:refresh";
export const REFRESH_APPLIED_EVENT = "reslope:refresh-applied";

/** Asks the open reader to show a version, or to load its page again when none is named. False when an unsent comment holds it back. */
export function requestArtifactRefresh(versionId?: string, automatic = false): boolean {
  return window.dispatchEvent(new CustomEvent(ARTIFACT_REFRESH_EVENT, { cancelable: true, detail: { versionId, automatic } }));
}

/** Carries out refreshes. One that an unsent comment holds back happens as soon as that comment is gone. */
export function useArtifactRefresh(refresh: (reload: boolean) => void) {
  const run = useEffectEvent(refresh);
  const held = useRef<{ reload: boolean }>(null);
  useEffect(() => {
    const onRefresh = (event: Event) => {
      const { versionId, automatic = false } = (event as CustomEvent).detail ?? {};
      const reload = !versionId;
      if ((held.current && automatic) || !window.dispatchEvent(new CustomEvent("reslope:before-comment-scope-change", { cancelable: true, detail: { automatic } }))) {
        held.current = { reload };
        event.preventDefault();
        return;
      }
      held.current = null;
      run(reload);
    };
    const onDraftCleared = () => {
      if (!held.current) return;
      const { reload } = held.current;
      held.current = null;
      run(reload);
      window.dispatchEvent(new Event(REFRESH_APPLIED_EVENT));
    };
    window.addEventListener(ARTIFACT_REFRESH_EVENT, onRefresh);
    window.addEventListener("reslope:comment-draft-cleared", onDraftCleared);
    return () => {
      window.removeEventListener(ARTIFACT_REFRESH_EVENT, onRefresh);
      window.removeEventListener("reslope:comment-draft-cleared", onDraftCleared);
    };
  }, []);
}
