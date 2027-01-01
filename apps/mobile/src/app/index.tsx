import { Redirect, router, useIsFocused } from "expo-router";
import { useState } from "react";
import { useData, type Library as Shown } from "@/data";
import { useLibraryLook } from "@/theme";
import { awaitingShortcut } from "@/shortcut-wakes";
import { useFromOtherApps } from "@/screens/from-other-apps";
import { Library } from "@/screens/library";
import { Unreadable } from "@/screens/unreadable";

/** The library that the person had open last, or the way to a first one. */
export default function Start() {
  const { current, arrival, unreadable } = useData().accounts;
  // An external shortcut has this screen behind it. Leave the feed asleep until the first visit,
  // and keep its scroll position on later visits while the account stays the same.
  const focused = useIsFocused(), [seen, setSeen] = useState<string>();
  useLibraryLook(current);
  if (focused && seen !== current?.id) setSeen(current?.id);
  if (awaitingShortcut() || !focused && (!current || current.id !== seen)) return null;
  if (unreadable) return <Unreadable />;
  if (!current) return <Redirect href="/welcome" />;
  return <Open library={current} arrival={arrival} />;
}

function Open({ library: current, arrival }: { library: Shown; arrival?: number }) {
  useFromOtherApps();
  // With a key for each account, nothing of one can stay on the screen or arrive in another.
  return <Library key={`${current.id} ${arrival ?? ""}`} library={current} signedIn={arrival !== undefined}
    onAccount={() => router.navigate(`/account/${current.id}`)} onAddServer={() => router.navigate("/add-server?from=library")}
    onSettings={() => router.navigate("/settings")} onNotifications={() => router.navigate("/notifications")}
    onTemplates={slug => router.push({ pathname: "/templates", params: { library: current.id, ...(slug && { slug }) } })}
    onTemplate={({ id, workspace }) => router.push({ pathname: "/templates", params: { library: current.id, id, workspace } })}
    onFolder={({ id, name }, filter) => router.navigate({ pathname: "/folder/[id]", params: { id, name, ...(filter && { filter: JSON.stringify(filter) }) } })}
    onOffline={() => router.navigate("/offline")} onCopy={({ slug, title, kind }) => router.navigate({ pathname: "/artifact/[slug]", params: { slug, title, kind, copy: "1" } })} />;
}
