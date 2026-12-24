import { useEffect, useEffectEvent } from "react";

/** A keyboard on screen leaves little of the page. While `typing` in a sheet, `reveal` scrolls the commented place once into what is free above the sheet. */
export function useRoomToWrite(typing: boolean, reveal: () => void) {
  const show = useEffectEvent(reveal);
  useEffect(() => {
    if (!typing) return;
    // The sheet takes its height above the keyboard first.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => show()); });
    return () => cancelAnimationFrame(frame);
  }, [typing]);
}
