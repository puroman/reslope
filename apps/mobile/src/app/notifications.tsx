import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { isUsable, useData } from "@/data";
import { Notifications } from "@/screens/notifications";

export default function NotificationsPage() {
  const { accounts: { libraries }, allowsHttp, openLibrary } = useData();
  const home = () => router.dismissTo("/");
  return libraries.some(library => isUsable(library, allowsHttp)) ? <Notifications onLibrary={id => { openLibrary(id); home(); }}
    onOpen={(library, notice, { link: { id: link, ...about } = {}, ...target }) => router.navigate({ pathname: "/artifact/[slug]", params: { ...target, library: library.id, notice, link, ...about } })} /> : <Home />;
}

/** The first page says why no library can be asked. */
function Home() {
  useFocusEffect(useCallback(() => { router.dismissTo("/"); }, []));
  return null;
}
