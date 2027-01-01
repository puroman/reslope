import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { isUsable, useData, type Notice } from "@/data";
import { useLibraryLook } from "@/theme";
import { Mail } from "@/screens/mail";

/** One message of the inbox. Only the app itself opens this page, so what it is given is what the inbox showed. */
export default function MailPage() {
  const { library: id, notice: given } = useLocalSearchParams<{ library: string; notice: string }>(), { accounts: { libraries }, allowsHttp } = useData();
  const library = libraries.find(library => library.id === id), [notice] = useState(() => JSON.parse(given) as Notice);
  useLibraryLook(library);
  return library && isUsable(library, allowsHttp) ? <Mail library={library} notice={notice}
    onOpen={({ link: { id: link, ...about } = {}, ...target }) => router.navigate({ pathname: "/artifact/[slug]", params: { ...target, library: id, notice: notice.id, link, ...about } })} /> : <Away />;
}

/** The inbox says why the account cannot be asked. */
function Away() {
  useFocusEffect(useCallback(() => { router.dismissTo("/notifications"); }, []));
  return null;
}
