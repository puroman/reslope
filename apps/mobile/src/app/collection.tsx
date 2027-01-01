import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useData } from "@/data";
import { useLibraryLook } from "@/theme";
import { CollectionEdit } from "@/screens/collection-edit";
import { reloadFeeds } from "@/screens/feed";

/** The name and the tags of a collection, over its page. */
export default function Collection() {
  const { library, id, name, tags } = useLocalSearchParams<{ library: string; id: string; name: string; tags: string }>(), { current } = useData().accounts;
  // It belongs to the account that was open when the person tapped it.
  const [opened] = useState(current);
  useLibraryLook(opened);
  if (!opened || opened.id !== library || current?.id !== library || current.expired) return <Redirect href="/" />;
  return <CollectionEdit library={opened} folder={{ id, name, tags: tags ? tags.split(",") : [] }} done={() => { reloadFeeds(); router.back(); }} />;
}
