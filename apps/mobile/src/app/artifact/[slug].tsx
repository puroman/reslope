import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useData } from "@/data";
import { ArtifactPage } from "@/screens/artifact";

export default function Artifact() {
  const { slug, title, kind, version } = useLocalSearchParams<{ slug: string; title: string; kind?: string; version?: string }>(), { current } = useData().accounts;
  // The artifact belongs to the account that was open when the person tapped it.
  const [library] = useState(current);
  return library && library.id === current?.id && !current.expired
    ? <ArtifactPage library={library} slug={slug} title={title} kind={kind} version={version} onBack={() => router.dismissTo("/")} onLeave={router.back} /> : <Home />;
}

/** The first page says why the library cannot be shown. */
function Home() {
  useFocusEffect(useCallback(() => { router.dismissTo("/"); }, []));
  return null;
}
