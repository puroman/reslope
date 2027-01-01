import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useData } from "@/data";
import { useLibraryLook } from "@/theme";
import { readFilter } from "@/filters";
import { FolderPage } from "@/screens/folder";

export default function Folder() {
  const { id, name, filter } = useLocalSearchParams<{ id: string; name: string; filter?: string }>(), { current } = useData().accounts;
  // The folder belongs to the account that was open when the person tapped it.
  const [library] = useState(current);
  useLibraryLook(library);
  return library && library.id === current?.id && !current.expired ? <FolderPage library={library} folder={{ id, name }} narrowed={readFilter(filter)} onTemplate={slug => router.push({ pathname: "/templates", params: { library: library.id, slug } })}
    onEdit={({ id, name, tags = [] }) => router.push({ pathname: "/collection", params: { library: library.id, id, name, tags: tags.join() } })}
    onBack={() => router.dismissTo("/")} onOffline={() => router.navigate("/offline")} /> : <Home />;
}

/** The first page says why the library cannot be shown. */
function Home() {
  useFocusEffect(useCallback(() => { router.dismissTo("/"); }, []));
  return null;
}
