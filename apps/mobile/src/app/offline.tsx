import { router } from "expo-router";
import { Offline } from "@/screens/offline";

export default function OfflinePage() {
  return <Offline onOpen={({ id }, { slug, title, kind, version }) => router.navigate({ pathname: "/artifact/[slug]", params: { slug, title, kind, version, library: id } })} />;
}
