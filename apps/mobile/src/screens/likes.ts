import { countText } from "@reslope/contracts/i18n";
import { isRefused } from "@reslope/ui/comments/core/feed";
import { createLikes, type LikesSource } from "@reslope/ui/comments/core/likes";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import type { MenuItem } from "@/parts/menu";
import { phoneClock } from "@/screens/comments";
import { onActivity } from "@/screens/return";

/** The likes of an artifact, asked for from `start` until the function that it gives is called. */
function likesOf(connect: (signal: AbortSignal) => LikesSource) {
  let source: LikesSource;
  const likes = createLikes({ read: () => source.read(), save: liked => source.save(liked) }, phoneClock);
  return {
    ...likes,
    start() {
      const stop = new AbortController();
      source = connect(stop.signal);
      const end = likes.poll.start(), remove = onActivity(likes.poll.visibilityChanged);
      return () => { remove(); end(); stop.abort(); };
    },
  };
}

/** The entry that likes the artifact or takes that back. None until the server has said how it is, nor for who may not. `there`: the page is on the
    screen. `offline`: it is a copy of the phone. */
export function useLike(library: Library, slug: string, { there, offline, say }: { there: boolean; offline: boolean; say: (text: string) => void }): MenuItem | undefined {
  const { commentServer } = useData(), likes = useMemo(() => likesOf(signal => commentServer(library, slug, signal).likes), [commentServer, library, slug]);
  /** The server has said no to a like here. It still says how many there are. */
  const [refused, setRefused] = useState<object>(), { likes: { count, liked }, known, saving } = useSyncExternalStore(likes.subscribe, likes.getState);
  const asks = useIsFocused() && there && !offline;
  useEffect(() => asks ? likes.start() : undefined, [likes, asks]);
  if (refused === likes || known !== "yes" && !offline) return;
  // What the person wants counts until the server has answered.
  const on = liked !== saving, all = count + Number(on) - Number(liked);
  return {
    title: on ? t("Liked") : t("Like"), icon: on ? "liked" : "like", subtitle: all > 0 ? countText(t, all, "1 like", "{n} likes") : undefined, disabled: offline || saving,
    async onPress() {
      try { await likes.press(); } catch (cause) {
        if (isRefused(cause)) setRefused(likes);
        // The server may have it, and only the answer was lost.
        likes.poll.soon();
        say(isRefused(cause) ? t("You can’t do that any more.") : t("Could not confirm your like. Try again."));
      }
    },
  };
}
