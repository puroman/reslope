import { accessAudiences, AUDIENCE_LABELS } from "@reslope/contracts/sharing-policy";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { nameAmong, tellApart, useData, type Folder, type Library, type Page } from "@/data";
import { useLibraryLook } from "@/theme";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Group, GroupedPage, type Row } from "@/parts/groups";
import { Header, useTopSpace } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { useKeyboardHeight } from "@/parts/keyboard";
import type { Choices, Outcome } from "@/publishing";
import type { Share } from "@/shares";
import { bytesText } from "@/size";

/** How far it is. */
interface Stage {
  /** It is being sent. */
  busy?: boolean;
  /** How much of it the server has, from 0 to 1. Only what goes in parts can say so. */
  part?: number;
  /** Why it stopped. */
  problem?: string;
  /** Nobody knows whether it arrived. The next try only finds the first one if nothing has changed. */
  unsure?: boolean;
  /** The artifact is there, but not yet in its folder or open to others. */
  slug?: string;
}

interface Props {
  file: Share;
  /** Where a sample state begins. */
  initial?: Stage;
  onCancel: () => void;
  onPublished: (artifact: { library: Library; slug: string; title: string }) => void;
}

/** The server's. */
const titleLimit = 120;
/** Without the passcode, which the person would have to see afterwards. */
const audiences = accessAudiences(true);

/** The person names a file from another app and chooses where it goes and who can open it. */
export function NewArtifact({ file, initial = {}, onCancel, onPublished }: Props) {
  const { accounts: { libraries, current }, allowsHttp, publish, arrange } = useData(), { bottom } = useSafeAreaInsets(), top = useTopSpace(), keyboard = useKeyboardHeight();
  const usable = libraries.filter(({ expired, insecure }) => !expired && (!insecure || allowsHttp));
  const [, stem = file.name, ending = ""] = /^(.+?)\.((?:tar\.)?[a-z0-9]{1,5})$/i.exec(file.name) ?? [], name = stem.slice(0, titleLimit);
  const [title, setTitle] = useState(name), [id, setId] = useState((usable.find(({ id }) => id === current?.id) ?? usable[0])?.id);
  // If its sign-in ends, the person chooses again: another server never takes its place by itself.
  const library = usable.find(library => library.id === id);
  useLibraryLook(library);
  const [{ folder, audience }, setChosen] = useState<Omit<Choices, "title">>({ audience: "private" });
  const [{ busy, part, problem, unsure, slug }, setStage] = useState(initial), fixed = busy || unsure, stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);
  const { answer, again } = useFolders(library), folders = answer?.ok ? answer.items : [];

  const places: Row = fixed ? { title: t("Collection"), value: folder?.name ?? t("No collection") } : answer?.ok === false
    ? { title: t("Collection"), subtitle: t("Your collections didn’t load. Tap to try again."), onPress: again }
    : folders.length === 0 ? { title: t("Collection"), value: t("No collection") }
    : { title: t("Collection"), options: [t("No collection"), ...folders.map(({ name }) => name)], chosen: folders.findIndex(({ id }) => id === folder?.id) + 1,
      onChoose: index => setChosen({ folder: folders[index - 1], audience }) };
  const server: Row = library && (fixed || slug) ? { id: "server", title: library.name, subtitle: tellApart(library, libraries) } : { id: "server", title: library?.name ?? t("Choose a server"), subtitle: library && tellApart(library, libraries),
    options: usable.map(each => nameAmong(each, usable)), chosen: usable.findIndex(each => each.id === id), onChoose(index) {
      const next = usable[index]!.id;
      if (next === id) return;
      setId(next);
      // It knows nothing of the choices for the other one.
      setChosen({ audience: "private" });
      setStage({});
    } };
  const access = { title: t("Who can open it"), options: audiences.map(each => t(AUDIENCE_LABELS[each])), chosen: audiences.indexOf(audience as "private"),
    onChoose: (index: number) => setChosen({ folder, audience: audiences[index]! }) };
  const send = async () => {
    if (!library) return;
    const { signal } = stop.current = new AbortController(), choices = { title: title.trim() || name, folder, audience };
    setStage({ busy: true, unsure, slug });
    const outcome: Outcome = slug ? { kind: "published", slug, missing: await arrange(library, slug, choices, signal) } : await publish(library, file, choices, {
      progress: (done, total) => setStage({ busy: true, unsure, part: done / total }),
      // The server has all of it and unpacks it now.
      processing: () => setStage({ busy: true, unsure }),
    }, signal);
    if (signal.aborted) return;
    if (outcome.kind === "published" && !outcome.missing) return onPublished({ library, slug: outcome.slug, title: choices.title });
    // An earlier try can have let others in, and only a try that gets to the access again finds that out.
    if (outcome.kind === "published" && slug && unsure && outcome.missing === "folder") outcome.missing = "unclear";
    const problem = why(outcome, unsure);
    setStage({ problem, unsure: outcome.kind === "stopped" ? outcome.problem.kind === "unknown" : outcome.kind === "published" ? outcome.missing === "unclear" : unsure, slug: outcome.kind === "published" ? outcome.slug : undefined });
    AccessibilityInfo.announceForAccessibility(problem);
  };
  const percent = busy && part !== undefined && part < 1 ? Math.floor(part * 100) : undefined;
  const action = { label: !busy ? problem ? t("Try again") : t("Publish") : percent === undefined ? t("Publishing…") : Platform.OS === "ios" ? `${percent}%` : t("Publishing… {percent}%", { percent }), busy, part: percent, disabled: !library, onPress: () => void send() };
  return (
    <View className="flex-1 bg-grouped" style={{ paddingTop: top }}>
      <Header title={t("New artifact")} onCancel={onCancel} action={action} />
      <View className="flex-row items-center gap-3.5 px-4 pt-1.5 android:pb-2.5">
        <View className="size-14 items-center justify-center rounded-field bg-bg-active android:rounded-file"><Icon name="document" size={24} color="text-secondary" /></View>
        <View className="flex-1 gap-1">
          <TextInput
            accessibilityLabel={t("Title")}
            className="rounded-field border border-border-field bg-card px-3.5 text-plain-base text-foreground focus:border-2 focus:border-ring focus:px-3.25 ios:min-h-11.5 android:min-h-13 android:rounded-lg android:bg-transparent"
            placeholder={name}
            placeholderTextColorClassName="accent-muted-foreground"
            cursorColorClassName="accent-ring"
            selectionColorClassName="accent-ring android:accent-accent-subtle"
            selectionHandleColorClassName="accent-ring"
            enterKeyHint="done"
            maxLength={titleLimit}
            editable={!fixed && !slug}
            value={title}
            onChangeText={setTitle}
          />
          <Text className="pl-3.5 text-xs text-muted-foreground">{[ending.toUpperCase(), bytesText(file.size)].filter(Boolean).join(" · ")}</Text>
        </View>
      </View>
      {problem && (
        // With the largest text a long reason would fill the screen and push the rest off it.
        <ScrollView className="max-h-1/2 shrink-0 grow-0" alwaysBounceVertical={false}>
          <View className="flex-row items-center gap-2 px-5 pt-4 android:pb-2" accessible accessibilityRole="alert">
            <Icon name="problem" size={20} color="destructive" />
            <Text className="shrink text-md text-destructive">{problem}</Text>
          </View>
        </ScrollView>
      )}
      <View className={`flex-1 ${busy ? "opacity-64" : ""}`}>
        <GroupedPage>
          <Group rows={[
            ...(usable.length > 1 || (usable.length && !library) ? [server] : []),
            ...(library ? [places, fixed ? { title: access.title, value: access.options[access.chosen]! } : access] : []),
          ]} footer={!library ? unusable(current, allowsHttp)
            : usable.length > 1 ? undefined : t("Publishing to {name} as {person}", { name: library.name, person: library.email || library.person })} />
        </GroupedPage>
      </View>
      {Platform.OS === "android" && <View className="px-4 pt-2.5" style={{ paddingBottom: keyboard + bottom + 12 }}><Button {...action} /></View>}
    </View>
  );
}

const unusable = (current: Library | undefined, allowsHttp: boolean) => current?.insecure && !allowsHttp
  ? t("{name}’s address isn’t encrypted. You can allow that in Reslope’s settings.", { name: current.name }) : t("Your session has expired. Sign in again in your library.");

/** What the person reads when it did not work. `unsure` is what an earlier try has left. */
function why(outcome: Outcome, unsure?: boolean) {
  switch (outcome.kind) {
    case "published": return outcome.missing === "folder" ? t("Published, but it isn’t in the collection yet, and only you can open it. Tap “Try again” to do only the rest.")
      : outcome.missing === "unclear" ? t("Published, but it isn’t clear whether the access was changed. Tap “Try again” to check.")
      : t("Published, but the access wasn’t changed, and only you can open it. Tap “Try again” to repeat only this step.");
    // With what `src/publishing.ts` asks for.
    case "too-old": return t("This server runs an older Reslope. To publish from the phone it has to be on version 0.4.0 or newer. Until then, publish in your browser.");
    case "unreachable": return unsure ? t("It is not clear whether the upload arrived. Try again to check.") : t("The connection was lost. Nothing was published.");
    case "stopped": {
      const { message, quota } = outcome.problem;
      return !quota ? message : quota.kind === "sites" ? t("You have {used} of {limit} artifacts. Delete one first.", { used: quota.used, limit: quota.limit })
        : t("You use {used} of {limit}, and this upload needs {requested} more. Delete an artifact or upload smaller files.", { used: bytesText(quota.used), limit: bytesText(quota.limit), requested: bytesText(quota.requested) });
    }
  }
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
