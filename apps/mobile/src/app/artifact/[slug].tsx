import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { isUsable, useData } from "@/data";
import { ArtifactPage } from "@/screens/artifact";
import { markNotice } from "@/screens/marked";

export default function Artifact() {
  const { slug, title, kind, version, library: id, notice, thread, message } = useLocalSearchParams<{ slug: string; title: string; kind?: string; version?: string; library?: string; notice?: string; thread?: string; message?: string }>();
  const { accounts: { libraries, current }, allowsHttp, readNotice } = useData(), now = id ? libraries.find(library => library.id === id) : current;
  // The artifact belongs to the account that was open when the person tapped it, or to that of the notification.
  const [library] = useState(now), [goal] = useState(() => thread && message && notice && library ? { thread, message, onThere: () => void readNotice(library, { id: notice }), onGone: () => markNotice(library.id, notice, "gone") } : undefined);
  return library && library.id === now?.id && isUsable(now, allowsHttp)
    ? <ArtifactPage library={library} slug={slug} title={title} kind={kind} version={version} goal={goal} onBack={() => router.dismissTo("/")} onLeave={router.back} /> : <Away to={id ? "/notifications" : "/"} />;
}

/** That page says why the library cannot be shown. */
function Away({ to }: { to: "/" | "/notifications" }) {
  useFocusEffect(useCallback(() => { router.dismissTo(to); }, [to]));
  return null;
}
