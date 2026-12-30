import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useData } from "@/data";
import { FolderPage } from "@/screens/folder";

export default function Folder() {
  const { id, name } = useLocalSearchParams<{ id: string; name: string }>(), { current } = useData().accounts;
  // The folder belongs to the account that was open when the person tapped it.
  const [library] = useState(current);
  return library && library.id === current?.id && !current.expired ? <FolderPage library={library} folder={{ id, name }} onTemplate={slug => router.push({ pathname: "/templates", params: { library: library.id, slug } })}
    onBack={() => router.dismissTo("/")} onOffline={() => router.navigate("/offline")} /> : <Home />;
}

/** The first page says why the library cannot be shown. */
function Home() {
  useFocusEffect(useCallback(() => { router.dismissTo("/"); }, []));
  return null;
}
