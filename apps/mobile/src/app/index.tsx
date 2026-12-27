import { Redirect, router } from "expo-router";
import { useData } from "@/data";
import { Library } from "@/screens/library";
import { Unreadable } from "@/screens/unreadable";

/** The library that the person had open last, or the way to a first one. */
export default function Start() {
  const { current, arrival, unreadable } = useData().accounts;
  if (unreadable) return <Unreadable />;
  if (!current) return <Redirect href="/welcome" />;
  // With a key for each account, nothing of one can stay on the screen or arrive in another.
  return <Library key={`${current.id} ${arrival ?? ""}`} library={current} signedIn={arrival !== undefined}
    onAccount={() => router.navigate(`/account/${current.id}`)} onSettings={() => router.navigate("/settings")} onNotifications={() => router.navigate("/notifications")}
    onFolder={({ id, name }) => router.navigate({ pathname: "/folder/[id]", params: { id, name } })}
    onOffline={() => router.navigate("/offline")} onCopy={({ slug, title, kind }) => router.navigate({ pathname: "/artifact/[slug]", params: { slug, title, kind, copy: "1" } })} />;
}
