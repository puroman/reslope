import { useCallback, useSyncExternalStore } from "react";
import { Monitor, Server } from "lucide-react";
import { MenuItem } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import type { Move } from "../moves";

/** The app writes this into the page of the library on this computer about all its artifacts, and into the page of a server only about its own that are also here. */
interface Word { server: string; state?: "same" | "not-sent" | "newer-there" | "both-changed" | "unknown-here" | "gone-there"; maySend?: boolean; /** The last comparison got no answer. */ unsure?: boolean; move?: "first-get" | "new" | "send" | "get" | "keep" | "take"; n?: number; total?: number }
declare global { interface Window { reslopeMoves?: Record<string, Word> | null; /** The name of this computer, on the page of a server. */ reslopeHere?: string } }

const subscribe = (changed: () => void) => {
  window.addEventListener("reslope:moves", changed);
  return () => window.removeEventListener("reslope:moves", changed);
};
const loud = ["both-changed", "unknown-here", "gone-there"];

/** Takes the place of `../moves.ts`. The page can only ask for the window. The app draws it, and only the app can start a move. */
export function useMoves() {
  const { t, path } = useUi();
  const words = useSyncExternalStore(subscribe, () => window.reslopeMoves);
  return useCallback((slug: string): Move | undefined => {
    if (!words) return;
    const word = Object.hasOwn(words, slug) ? words[slug] : undefined;
    const here = window.reslopeHere;
    const open = () => window.location.assign(path("/api/desktop/move?" + new URLSearchParams({ artifact: slug })));
    if (!word && here) return { open, line: <MenuItem label={t("Get to {here}", { here })} icon={<Monitor size={16} />} onClick={open} /> };
    if (!word) return { open, line: <MenuItem label={t("Send to a server")} icon={<Server size={16} />} onClick={open} /> };
    const { server, state = "same", maySend, unsure, move, n, total = 1 } = word;
    const text = n ? move === "first-get" || move === "get" || move === "take" ? t("Getting…") : total > 1 ? t("Sending {n} of {total}", { n, total }) : t("Sending…")
      : { same: "", "not-sent": t("Changes not sent"), "newer-there": t("Newer on {server}", { server }), "both-changed": t("Changed on both"), "unknown-here": t("Changed on both"), "gone-there": t("Not found on {server}", { server }) }[state];
    const description = text || (unsure ? t("Couldn’t compare now") : t("Same on both"));
    // The server's own page says no more than this line. What is left to do stands in the library here.
    if (here) return { open, line: <MenuItem label={t("On {here}", { here })} description={description} icon={<Monitor size={16} />} onClick={open} /> };
    return {
      open, line: <MenuItem label={t("On {server}", { server })} description={description} icon={<Server size={16} />} onClick={open} />,
      word: text ? { text, loud: !n && loud.includes(state), next: n ? t("Show") : state === "gone-there" ? t("See options") : state === "not-sent" && maySend ? t("Send") : state === "newer-there" ? t("Get") : state === "both-changed" || state === "unknown-here" ? t("Choose") : t("Show") } : undefined,
    };
  }, [words, t, path]);
}
