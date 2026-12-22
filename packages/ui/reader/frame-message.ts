import { useEffect, useEffectEvent, type RefObject } from "react";

/** Messages from the artifact itself: only its own window counts, and its sandbox leaves it without an origin. */
export function useFrameMessage(frame: RefObject<HTMLIFrameElement | null>, hear: (data: Record<string, unknown>) => void) {
  const onMessage = useEffectEvent((event: MessageEvent) => {
    if (event.source && event.source === frame.current?.contentWindow && event.origin === "null" && event.data && typeof event.data === "object") hear(event.data);
  });
  useEffect(() => {
    const receive = (event: MessageEvent) => onMessage(event);
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
}
