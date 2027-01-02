import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { isUsable, useData } from "@/data";
import { useLibraryLook } from "@/theme";
import { ArtifactPage } from "@/screens/artifact";
import { markNotice } from "@/screens/marked";
import { noticePage } from "@/screens/mail";

export default function Artifact() {
  const { slug, title, kind, version, library: id, notice, thread, message, comments, copy, pin, published, link, site, file, name } = useLocalSearchParams<{ slug: string; title: string; kind?: string; version?: string; library?: string; notice?: string; thread?: string; message?: string; comments?: string; copy?: string; pin?: string; published?: string; link?: string; site?: string; file?: string; name?: string }>();
  const { accounts: { libraries, current }, allowsHttp, readNotice } = useData(), now = id ? libraries.find(library => library.id === id) : current;
  // The artifact belongs to the account that was open when the person tapped it, or to that of the notification or the kept copy.
  const [library] = useState(now), [goal] = useState(() => thread && message && notice && library ? { thread, message, page: noticePage(notice), link: link && site ? { id: link, site, file, name } : undefined, onThere: () => void readNotice(library, { id: notice }), onGone: () => markNotice(library.id, notice, "gone") } : thread ? { thread, message } : undefined);
  useLibraryLook(library);
  return library && library.id === now?.id && isUsable(now, allowsHttp)
    ? <ArtifactPage library={library} slug={slug} title={title} kind={kind} version={version} copyFirst={copy !== undefined} pin={pin === undefined || goal ? undefined : Number(pin)} published={published !== undefined} goal={goal} showComments={Boolean(comments)} onBack={() => router.dismissTo("/")} onLeave={router.back} onCopies={() => router.navigate("/offline")} /> : <Away to={notice ? "/notifications" : "/"} />;
}

/** That page says why the library cannot be shown. */
function Away({ to }: { to: "/" | "/notifications" }) {
  useFocusEffect(useCallback(() => { router.dismissTo(to); }, [to]));
  return null;
}
