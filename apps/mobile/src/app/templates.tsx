import { Redirect, router, useLocalSearchParams } from "expo-router";
import { isUsable, useData } from "@/data";
import { reloadFeeds } from "@/screens/feed";
import { TemplatePage } from "@/screens/templates";

/** A list, a choice from it, or a source on the library that was open at the time. */
export default function Templates() {
  const { library, id, workspace, slug } = useLocalSearchParams<{ library: string; id?: string; workspace?: string; slug?: string }>();
  const { accounts: { current }, allowsHttp } = useData();
  if (!current || current.id !== library || !isUsable(current, allowsHttp)) return <Redirect href="/" />;
  return <TemplatePage key={JSON.stringify([library, id, workspace, slug])} library={current} id={id} workspace={workspace} slug={slug}
    select={(id, workspace) => router.push({ pathname: "/templates", params: { library, id, workspace } })}
    close={router.back}
    created={({ title, slug }, kind) => {
      reloadFeeds();
      router.replace({ pathname: "/artifact/[slug]", params: { library, slug, title, kind, published: "1" } });
    }} />;
}
