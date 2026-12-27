import { accessAudiences, AUDIENCE_LABELS } from "@reslope/contracts/sharing-policy";
import { useEffect, useState } from "react";
import { Platform, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { nameAmong, tellApart, useData, type Audience, type Folder, type Library, type Page } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Group, GroupedPage, type Row } from "@/parts/groups";
import { Header, useTopSpace } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { useKeyboardHeight } from "@/parts/keyboard";
import { bytesText } from "@/size";

export interface NewFile { name: string; size: number }
export interface Publication { library: Library; title: string; folder?: Folder; audience: Audience }

interface Props {
  file: NewFile;
  onCancel: () => void;
  onPublish: (publication: Publication) => void;
}

/** The server's. */
const titleLimit = 120;
/** Without the passcode, which the person would have to see afterwards. */
const audiences = accessAudiences(true);

/** The person names a file from another app and chooses where it goes and who can open it. */
export function NewArtifact({ file, onCancel, onPublish }: Props) {
  const { accounts: { libraries, current }, allowsHttp } = useData(), { bottom } = useSafeAreaInsets(), top = useTopSpace(), keyboard = useKeyboardHeight();
  const usable = libraries.filter(({ expired, insecure }) => !expired && (!insecure || allowsHttp));
  const [, stem = file.name, ending = ""] = /^(.+?)\.((?:tar\.)?[a-z0-9]{1,5})$/i.exec(file.name) ?? [], name = stem.slice(0, titleLimit);
  const [title, setTitle] = useState(name), [id, setId] = useState((usable.find(({ id }) => id === current?.id) ?? usable[0])?.id);
  // If its sign-in ends, the person chooses again: another server never takes its place by itself.
  const library = usable.find(library => library.id === id);
  const [{ folder, audience }, setChosen] = useState<Pick<Publication, "folder" | "audience">>({ audience: "private" });
  const { answer, again } = useFolders(library), folders = answer?.ok ? answer.items : [];

  const places: Row = answer?.ok === false
    ? { title: t("Folder"), subtitle: t("Your folders didn’t load. Tap to try again."), onPress: again }
    : folders.length === 0 ? { title: t("Folder"), value: t("No folder") }
    : { title: t("Folder"), options: [t("No folder"), ...folders.map(({ name }) => name)], chosen: folders.findIndex(({ id }) => id === folder?.id) + 1,
      onChoose: index => setChosen({ folder: folders[index - 1], audience }) };
  const server: Row = { id: "server", title: library?.name ?? t("Choose a server"), subtitle: library && tellApart(library, libraries),
    options: usable.map(each => nameAmong(each, usable)), chosen: usable.findIndex(each => each.id === id), onChoose(index) {
      const next = usable[index]!.id;
      if (next === id) return;
      setId(next);
      // It knows nothing of the choices for the other one.
      setChosen({ audience: "private" });
    } };
  const publish = () => { if (library) onPublish({ library, title: title.trim() || name, folder, audience }); };
  return (
    <View className="flex-1 bg-grouped" style={{ paddingTop: top }}>
      <Header title={t("New artifact")} onCancel={onCancel} action={{ label: t("Publish"), disabled: !library, onPress: publish }} />
      <View className="flex-row items-center gap-3.5 px-4 pt-1.5 android:pb-2.5">
        <View className="size-14 items-center justify-center rounded-[14px] bg-bg-active android:rounded-[10px]"><Icon name="document" size={26} color="text-secondary" /></View>
        <View className="flex-1 gap-1">
          <TextInput
            accessibilityLabel={t("Title")}
            className="rounded-[14px] border border-border-field bg-card px-3.5 text-[16px] text-foreground focus:border-2 focus:border-ring focus:px-[13px] ios:min-h-11.5 android:min-h-13 android:rounded-lg android:bg-transparent"
            placeholder={name}
            placeholderTextColorClassName="accent-muted-foreground"
            cursorColorClassName="accent-ring"
            selectionColorClassName="accent-ring android:accent-accent-subtle"
            selectionHandleColorClassName="accent-ring"
            enterKeyHint="done"
            maxLength={titleLimit}
            value={title}
            onChangeText={setTitle}
          />
          <Text className="pl-3.5 text-[13px]/[18px] text-muted-foreground">{[ending.toUpperCase(), bytesText(file.size)].filter(Boolean).join(" · ")}</Text>
        </View>
      </View>
      <GroupedPage>
        <Group rows={[
          ...(usable.length > 1 || (usable.length && !library) ? [server] : []),
          ...(library ? [places, { title: t("Who can open it"), options: audiences.map(each => t(AUDIENCE_LABELS[each])), chosen: audiences.indexOf(audience as "private"),
            onChoose: (index: number) => setChosen({ folder, audience: audiences[index]! }) }] : []),
        ]} footer={!library ? t("Your session has expired. Sign in again in your library.")
          : usable.length > 1 ? undefined : t("Publishing to {name} as {person}", { name: library.name, person: library.email || library.person })} />
      </GroupedPage>
      {Platform.OS === "android" && <View className="px-4 pt-2.5" style={{ paddingBottom: keyboard + bottom + 12 }}><Button label={t("Publish")} disabled={!library} onPress={publish} /></View>}
    </View>
  );
}

/** The folders of a library. The answer for an earlier one is dropped. */
function useFolders(library?: Library) {
  const { readFolders } = useData(), [turn, setTurn] = useState(0), [read, setRead] = useState<{ library: Library; answer: Page<Folder> }>();
  useEffect(() => {
    if (!library) return;
    const stop = new AbortController();
    void readFolders(library, stop.signal).then(answer => { if (!stop.signal.aborted) setRead({ library, answer }); });
    return () => stop.abort();
  }, [library, readFolders, turn]);
  return { answer: read && read.library.id === library?.id ? read.answer : undefined, again() { setRead(undefined); setTurn(turn + 1); } };
}
