import { shortAddress } from "@reslope/connections/check";
import { useCallback, useMemo, useState } from "react";
import { Platform, View } from "react-native";
import type { Copy } from "@/copies";
import { isUsable, tellApart, useData, type Folder, type Library as Shown } from "@/data";
import { t } from "@/i18n";
import { Kept } from "@/parts/artifact-card";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import type { MenuItem } from "@/parts/menu";
import { Message } from "@/parts/message";
import { Pane } from "@/parts/pane";
import { SearchField } from "@/parts/search-field";
import { useBell } from "@/screens/bell";
import { Artifacts } from "@/screens/artifacts";
import { useAttempt } from "@/screens/attempt";
import { Search, useWord } from "@/screens/search";
import { SignInWaiting } from "@/screens/sign-in-waiting";
import { useKeeping } from "@/screens/keeping";
import { useFailedPin } from "@/screens/failed-pin";
import { useTemplateAccess } from "@/screens/templates";
import { SignedOut } from "@/screens/signed-out";

interface Props {
  library: Shown;
  /** The person has just signed in. */
  signedIn?: boolean;
  /** The word that is in the search field when the person opens it first. */
  searchFor?: string;
  onAccount: () => void;
  onSettings: () => void;
  onNotifications: () => void;
  onTemplates?: (slug?: string) => void;
  onFolder: (folder: Folder) => void;
  /** The page with everything that the phone keeps. */
  onOffline: () => void;
  /** Opens what the phone keeps of an artifact. */
  onCopy: (copy: Copy) => void;
}

/** The library that is open: its artifacts, or why they cannot be shown, below the menu with the accounts. */
export function Library({ library, signedIn, searchFor, onAccount, onSettings, onNotifications, onTemplates, onFolder, onOffline, onCopy }: Props) {
  const { accounts: { libraries, left }, openLibrary, allowsHttp, rememberWord, copies } = useData();
  const bell = useBell(libraries.filter(each => isUsable(each, allowsHttp)));
  const [message, setMessage] = useState(signedIn), { cards, said: keeps, question } = useKeeping(library, onOffline), failed = useFailedPin(library), said = failed ? <Message {...failed} key={failed.key} /> : keeps;
  const { attempt, open, cancel } = useAttempt();
  const [searching, setSearching] = useState(false), { text, word, type } = useWord(searchFor);
  const close = useCallback(() => {
    setSearching(false);
    type("");
    // `type` only uses what never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { id, name, baseUrl, person, email, insecure } = library, several = libraries.length > 1, whose = { name, person: email || person };
  // Without http nobody can sign in either, so that comes first.
  const refused = insecure && !allowsHttp, expired = library.expired && !refused;
  const usable = !refused && !expired;
  const templates = useTemplateAccess(library, usable && Boolean(onTemplates)) ? onTemplates : undefined;
  const kept = useMemo(() => templates ? { ...cards, onTemplate: templates } : cards, [cards, templates]);
  const again = () => open({ baseUrl, allowInsecureHttp: insecure, name }, id);

  const about = several ? t("{name}, {person}. Switch server", whose) : t("{name}, {person}. Account and settings", whose);
  const accounts: MenuItem[] = several
    ? libraries.map(each => ({ id: each.id, title: each.name, subtitle: tellApart(each, libraries), on: each.id === id, onPress: () => openLibrary(each.id) }))
    : expired ? [{ title: t("Sign in again"), subtitle: whose.person, icon: "warning", onPress: again }]
      : [{ id, title: person, subtitle: email === person ? undefined : email, avatar: true, onPress: onAccount }];

  let page;
  if (refused) page = (
    <Centered kind="warning" icon="unlocked" title={t("{name}’s address isn’t encrypted", { name })}
      text={t("Reslope doesn’t connect to unencrypted servers, because others on the network could read your pages and your sign-in. You can allow them in Reslope’s settings.")}>
      <Button label={t("Open Reslope settings")} onPress={onSettings} />
    </Centered>
  );
  else if (expired && attempt?.problem) page = <SignInWaiting address={shortAddress(attempt.server)} problem={attempt.problem} busy={attempt.busy} onOpen={again} onCancel={cancel} />;
  else if (expired) page = (
    <Centered kind="warning" icon="key" title={t("Sign in to {name} again", { name })} text={copies.count(id) ? t("Your session has expired.") : t("Your session has expired. Any offline copies were removed.")}>
      <Button label={attempt ? t("Signing in…") : t("Sign in")} busy={attempt !== undefined} onPress={again} />
    </Centered>
  );
  else page = (
    <SearchField name={name} open={searching} text={text} onOpen={() => setSearching(true)} onText={type} onClose={close} onSend={() => {
      const sent = type(text, true);
      if (sent) rememberWord(library, sent);
    }}>
      <View className="flex-1">
        <Kept value={kept}>
          <Pane shown={!searching}><Artifacts library={library} quiet={Boolean(said)} onFolder={onFolder} onCopy={onCopy} /></Pane>
          {searching && <Pane shown><Search library={library} word={word} quiet={Boolean(said)} onWord={chosen => type(chosen, true)} /></Pane>}
        </Kept>
        {said ?? (message && !left && <Message text={t("Signed in to {name}", { name })} onDone={() => setMessage(false)} />)}
        <SignedOut />
        {question}
      </View>
    </SearchField>
  );
  return (
    <View className="flex-1 bg-background">
      <Header title={name} menu={{
        label: name,
        about: expired ? `${about}. ${t("Your session has expired.")}` : about,
        warning: expired,
        groups: [{ items: accounts }, { items: [
          ...(templates ? [{ title: t("Templates"), icon: "document" as const, onPress: () => templates() }] : []),
          { title: t("Offline"), icon: "offline", onPress: onOffline }, { title: t("Settings"), icon: "settings", onPress: onSettings }] }],
      }} hidden={Platform.OS === "android" && usable && searching}
        buttons={usable ? [
        ...Platform.OS === "android" ? [{ icon: "search", label: t("Search"), onPress: () => setSearching(true) } as const] : [],
        { icon: bell ? "notifications-new" : "notifications", label: bell ? t("Notifications, unread") : t("Notifications"), onPress: onNotifications },
      ] : []} />
      {page}
      {!usable && <SignedOut />}
    </View>
  );
}
