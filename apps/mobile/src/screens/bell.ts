import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { AppState } from "react-native";
import { useData, type Library } from "@/data";

/** Whether something is unread in any of these accounts. Each is asked when the page comes to the front, and then once a
    minute, but never while the app is away. One that does not answer stays as it was. */
export function useBell(libraries: Library[]) {
  const { hasUnread } = useData(), [unread, setUnread] = useState<string[]>([]), key = libraries.map(({ id }) => id).join(" ");
  useFocusEffect(useCallback(() => {
    let here = true;
    const ask = () => AppState.currentState === "active" && libraries.forEach(async library => {
      const { id } = library, some = await hasUnread(library).catch(() => undefined);
      if (here && some !== undefined) setUnread(before => before.includes(id) === some ? before : some ? [...before, id] : before.filter(each => each !== id));
    });
    ask();
    const timer = setInterval(ask, 60_000), { remove } = AppState.addEventListener("change", ask);
    return () => { here = false; clearInterval(timer); remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The accounts themselves are new objects each time.
  }, [hasUnread, key]));
  return libraries.some(({ id }) => unread.includes(id));
}
