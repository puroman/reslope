import { shortAddress } from "@reslope/connections/check";
import { useCallback, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import type { Copy } from "@/copies";
import { isUsable, useData, type Folder, type Library as Shown, type TemplateCard } from "@/data";
import type { Filter } from "@/filters";
import { t } from "@/i18n";
import { Kept } from "@/parts/artifact-card";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import { useDrawer } from "@/parts/drawer";
import { Message } from "@/parts/message";
import { Pane } from "@/parts/pane";
import { SearchField, type SearchCommands } from "@/parts/search-field";
import { useBell } from "@/screens/bell";
import { Artifacts } from "@/screens/artifacts";
import { useAttempt } from "@/screens/attempt";
import { Search, useWord } from "@/screens/search";
import { SignInWaiting } from "@/screens/sign-in-waiting";
import { useListMenu } from "@/screens/filters";
import { useKeeping } from "@/screens/keeping";
import { useFailedPin } from "@/screens/failed-pin";
import { Sidebar, type SidebarProps } from "@/screens/sidebar";
import { useTemplateAccess } from "@/screens/templates";
import { SignedOut } from "@/screens/signed-out";

interface Props {
  library: Shown;
  /** The person has just signed in. */
  signedIn?: boolean;
  /** The word that is in the search field when the person opens it first. */
  searchFor?: string;
  initialCollections?: boolean;
  onAccount: () => void;
  onAddServer: () => void;
  onSettings: () => void;
  onNotifications: () => void;
  onTemplates?: (slug?: string) => void;
  /** Opens one that a search has found. */
  onTemplate: (template: TemplateCard) => void;
  onFolder: (folder: Pick<Folder, "id" | "name">, filter?: Filter) => void;
  /** The page with everything that the phone keeps. */
  onOffline: () => void;
  /** Opens what the phone keeps of an artifact. */
  onCopy: (copy: Copy) => void;
}

/** The library that is open: its artifacts, or why they cannot be shown, below the menu with the accounts. */
export function Library({ library, signedIn, searchFor, initialCollections = false, onAccount, onAddServer, onSettings, onNotifications, onTemplates, onTemplate, onFolder, onOffline, onCopy }: Props) {
  const { accounts: { libraries, left, looks }, allowsHttp, rememberWord, copies } = useData();
  const drawer = useDrawer(), field = useRef<SearchCommands>(null);
  const [collections, setCollections] = useState(initialCollections);
  const bell = useBell(libraries.filter(each => isUsable(each, allowsHttp)));
  const [message, setMessage] = useState(signedIn), { cards, said: keeps, question } = useKeeping(library, onOffline), failed = useFailedPin(library), said = failed ? <Message {...failed} key={failed.key} /> : keeps;
  const [filter, setFilter] = useState<Filter>(), [tags, setTags] = useState<{ artifacts: string[]; collections: string[] }>({ artifacts: [], collections: [] });
  const onTags = useCallback((place: "artifacts" | "collections", next: string[]) => setTags(before => ({ ...before, [place]: next })), []);
  const view = collections ? "collections" : "artifacts", display = useListMenu({ view, tags: tags[view], where: collections ? { collections: true } : undefined, filter, onFilter: setFilter });
  const { attempt, open, cancel } = useAttempt();
  const [searching, setSearching] = useState(false), { text, word, type } = useWord(searchFor);
  const close = useCallback(() => {
    setSearching(false);
    type("");
    // `type` only uses what never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { id, name, baseUrl, person, email, insecure } = library, whose = { name, person: email || person };
  // Without http nobody can sign in either, so that comes first.
  const refused = insecure && !allowsHttp, expired = library.expired && !refused;
  const usable = !refused && !expired;
  const templates = useTemplateAccess(library, usable && Boolean(onTemplates)) ? onTemplates : undefined;
  const kept = useMemo(() => templates ? { ...cards, onTemplate: templates } : cards, [cards, templates]);
  const again = () => open({ baseUrl, allowInsecureHttp: insecure, name }, id);

  const about = t("Open sidebar. {name}, {person}", whose);
  function show(collections: boolean, next?: Filter) {
    if (searching) { field.current?.cancel(); close(); }
    setCollections(collections);
    setFilter(next);
  }
  const sidebar: SidebarProps = {
    library, usable, expired, unread: bell, inCollections: collections, searching, onAccount: expired ? again : onAccount,
    onAddServer, onSettings, onTemplates: templates, onNotifications, onOffline, onFolder, onSearch: () => field.current?.focus(),
    onChoose: next => show(next), filter, onFilter: setFilter,
    onPinned: next => next.folder ? onFolder(next.folder, next) : show(Boolean(next.collections), next),
  };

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
    <SearchField ref={field} name={name} open={searching} text={text} onOpen={() => setSearching(true)} onText={type} onClose={close} onSend={() => {
      const sent = type(text, true);
      if (sent) rememberWord(library, sent);
    }}>
      <View className="flex-1">
        <Kept value={kept}>
          <Pane shown={!searching}><Artifacts sidebar={sidebar} quiet={Boolean(said)} onCopy={onCopy} onTags={onTags} /></Pane>
          {searching && <Pane shown><Search library={library} word={word} quiet={Boolean(said)} onFolder={onFolder} onTemplate={onTemplate} onWord={chosen => type(chosen, true)} /></Pane>}
        </Kept>
        {said ?? (message && !left && <Message text={t("Signed in to {name}", { name })} onDone={() => setMessage(false)} />)}
        <SignedOut />
        {question}
      </View>
    </SearchField>
  );
  return (
    <View className="flex-1 bg-background">
      {!usable && <Sidebar {...sidebar} />}
      <Header title={usable && collections ? t("Collections") : name} menu={{
        library, look: looks?.get(library.baseUrl), about: expired ? `${about}. ${t("Your session has expired.")}` : about,
        hideTitle: !usable || !collections, onPress: () => drawer?.show(),
      }} hidden={Platform.OS === "android" && usable && searching}
        display={usable && !searching ? display : undefined} buttons={usable ? [
        ...Platform.OS === "android" ? [{ icon: "search", label: t("Search"), onPress: () => setSearching(true) } as const] : [],
        { icon: bell ? "inbox-new" : "inbox", label: bell ? t("Inbox, unread") : t("Inbox"), onPress: onNotifications },
      ] : []} />
      {page}
      {!usable && <SignedOut />}
    </View>
  );
}
