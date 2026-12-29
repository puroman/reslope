import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { isUsable, useData } from "@/data";
import { t } from "@/i18n";
import { Loading } from "@/parts/loading";
import { ArtifactPage } from "@/screens/artifact";
import { markNotice } from "@/screens/marked";
import { noticePage } from "@/screens/notifications";

export default function Artifact() {
  const { slug, title: said, kind: saidKind, version, library: id, notice, thread, message, copy, published, link, site, file, name } = useLocalSearchParams<{ slug: string; title?: string; kind?: string; version?: string; library?: string; notice?: string; thread?: string; message?: string; copy?: string; published?: string; link?: string; site?: string; file?: string; name?: string }>();
  const { accounts: { libraries, current }, allowsHttp, readNotice, readDetails } = useData(), now = id ? libraries.find(library => library.id === id) : current;
  // The artifact belongs to the account that was open when the person tapped it, or to that of the notification or the kept copy.
  const [library] = useState(now), [goal] = useState(() => thread && message && notice && library ? { thread, message, page: noticePage(notice), link: link && site ? { id: link, site, file, name } : undefined, onThere: () => void readNotice(library, { id: notice }), onGone: () => markNotice(library.id, notice, "gone") } : undefined);
  // A link says neither the title nor the kind, and the reader needs both from the start.
  const [{ title, kind }, setCard] = useState<{ title?: string; kind?: string }>({ title: said, kind: saidKind }), asks = title === undefined;
  useEffect(() => {
    if (!asks || !library) return;
    const stop = new AbortController();
    void readDetails(library, slug, stop.signal).then(details => { if (!stop.signal.aborted) setCard(details?.card ?? { title: slug }); });
    return () => stop.abort();
  }, [asks, library, slug, readDetails]);
  return library && library.id === now?.id && isUsable(now, allowsHttp)
    ? asks ? <Loading label={t("Loading…")} /> : <ArtifactPage library={library} slug={slug} title={title} kind={kind} version={version} copyFirst={copy !== undefined} published={published !== undefined} goal={goal} onBack={() => router.dismissTo("/")} onLeave={router.back} onCopies={() => router.navigate("/offline")} /> : <Away to={notice ? "/notifications" : "/"} />;
}

/** That page says why the library cannot be shown. */
function Away({ to }: { to: "/" | "/notifications" }) {
  useFocusEffect(useCallback(() => { router.dismissTo(to); }, [to]));
  return null;
}
