import { createArtifactClient, type TemplateSource } from "@reslope/client";
import { cleanName } from "@reslope/connections/names";
import type { TemplateCopy, TemplateDetail, TemplateScope } from "@reslope/contracts/templates";
import { copyNotice, privateNotice, removalNotice, retainedNotice, reviewFile, scopes, sharingWarning, useTemplateRead, useTemplateWrite } from "@reslope/ui/templates/model";
import { randomUUID } from "expo-crypto";
import { useFocusEffect, usePreventRemove } from "expo-router";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Alert } from "@/parts/alert";
import { Button } from "@/parts/button";
import { Cover } from "@/parts/cover";
import { coverQueue } from "@/parts/cover-queue";
import { Header, useScrollSpace } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { useKeyboardHeight } from "@/parts/keyboard";
import { Menu } from "@/parts/menu";
import { Tabs } from "@/parts/tabs";
import { madeBy } from "@/parts/template-row";
import { bytesText } from "@/size";
import { templateCard } from "@/template-card";

interface Props {
  library: Library;
  slug?: string;
  id?: string;
  workspace?: string;
  select: (id: string, workspace: string) => void;
  close: () => void;
  created: (copy: TemplateCopy, kind: TemplateDetail["kind"]) => void;
}

function useClient(library: Library) {
  const { sendFor } = useData();
  return useMemo(() => createArtifactClient({ baseUrl: library.baseUrl, fetch: sendFor(library) as typeof fetch }), [library, sendFor]);
}

/** An older server or an unavailable connection leaves the existing library unchanged. */
export function useTemplateAccess(library: Library, usable: boolean, feature: "template-library" | "template-address" = "template-library") {
  const client = useClient(library);
  const { value } = useTemplateRead(useCallback(async (signal: AbortSignal) =>
    usable && client.hasFeature(await client.instance(signal), feature, signal), [client, usable, feature]));
  return value;
}

const secondary = "text-md/5.25 text-text-secondary";
const input = "min-h-12 rounded-xl border border-border-field bg-card px-3 py-2 text-plain-base text-foreground focus:border-ring";

export function Page({ title, children }: { title: string; children: ReactNode }) {
  const { top, bottom } = useScrollSpace(), keyboard = useKeyboardHeight();
  return <View className="flex-1 bg-background">
    <Header title={title} />
    <ScrollView contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-4 px-4" contentContainerStyle={{ paddingTop: top + 12, paddingBottom: bottom + 24 + (Platform.OS === "android" ? keyboard : 0) }}>
      {children}
    </ScrollView>
  </View>;
}

function Options({ values, chosen, choose }: { values: readonly (TemplateScope | "")[]; chosen: string; choose: (value: TemplateScope | "") => void }) {
  return <Tabs names={values.map(value => value ? t(scopes[value]) : t("All"))} current={values.findIndex(value => value === chosen)}
    onChange={index => choose(values[index]!)} />;
}

export const Problem = ({ text }: { text: string }) => <Text accessibilityRole="alert" className="text-base text-destructive">{t(text)}</Text>;
const Loading = ({ problem, retry }: { problem?: string; retry: () => void }) => problem ? <>
  <Problem text={problem} /><Button label={t("Try again")} onPress={retry} />
</> : <Text className={secondary}>{t("Loading…")}</Text>;

export function TemplatePage(props: Props) {
  if (props.slug) return <Save {...props} slug={props.slug} />;
  if (props.id) return <Details {...props} id={props.id} />;
  return <List {...props} />;
}

const limit = 18;
function List({ library, select }: Props) {
  const { templates } = useClient(library);
  const [query, setQuery] = useState(""), [scope, setScope] = useState<TemplateScope | "">(""), [offset, setOffset] = useState(0);
  const [queue] = useState(coverQueue);

  const [workspaceId, setWorkspaceId] = useState<string>();
  const q = query.trim();
  const { value, problem, refresh } = useTemplateRead(useCallback((signal: AbortSignal) =>
    templates.list({ q: q || undefined, scope: scope || undefined, offset, limit }, { signal, workspaceId }), [templates, q, scope, offset, workspaceId]), q ? 240 : 0);
  // A saved change or removal on the screen above can change any answer.
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return <Page title={t("Templates")}>
    <TextInput accessibilityLabel={t("Find by task")} placeholder={t("Find by task")} placeholderTextColorClassName="accent-muted-foreground"
      className={input} maxLength={200} value={query} onChangeText={text => { setOffset(0); setQuery(text); }} />
    <Options values={value?.builtinTemplates === false && scope !== "builtin" ? ["", "personal", "workspace"] : ["", "builtin", "personal", "workspace"]} chosen={scope} choose={value => { setOffset(0); setScope(value); }} />
    {value?.workspaces && value.workspaces.length > 1 && <Menu label={cleanName(value.workspaceName) || value.workspaceId} maxWidth={260}
      about={t("Choose workspace")} groups={[{ items: value.workspaces.map(each => ({
        id: each.workspaceId, title: cleanName(each.workspaceName) || each.workspaceId, on: each.workspaceId === value.workspaceId,
        onPress: () => { setWorkspaceId(each.workspaceId); setOffset(0); },
      })) }]} />}
    {!value ? <Loading problem={problem} retry={() => { setWorkspaceId(undefined); refresh(); }} /> : <>
      {!value.templates.length && <Text className="text-lg font-medium text-foreground">{t("No templates found")}</Text>}
      {value.templates.map(item => { const card = templateCard(item, value.workspaceId); return card && <Pressable key={item.id} accessibilityRole="button" onPress={() => select(item.id, value.workspaceId)}
        className="gap-2 rounded-2xl bg-grouped android:bg-card p-4 active:opacity-60">
        <View className="flex-row items-center gap-3">
          {card.picture.cover && <View className="w-18"><Cover library={library} artifact={card.picture} queue={queue} round={0} small="row" /></View>}
          <View className="flex-1">
            <Text className="text-plain-lg font-semibold text-foreground">{card.title}</Text>
            <Text numberOfLines={1} className="text-sm text-muted-foreground">{madeBy(card).line}</Text>
          </View>
        </View>
        {item.description ? <Text className={secondary}>{item.description}</Text> : null}
        {q && item.matches.length > 0 ? <Text className="text-sm text-accent-text">{t("Matches {terms}", { terms: item.matches.join(", ") })}</Text> : null}
      </Pressable>; })}
      {offset > 0 && <Button quiet label={t("Previous")} onPress={() => setOffset(offset - limit)} />}
      {offset + limit < value.total && <Button quiet label={t("Next")} onPress={() => setOffset(offset + limit)} />}
      <Text className={secondary}>{t("To add one, touch and hold an artifact you own and choose “Save as template”. To upload a file, share it with Reslope first.")}</Text>
    </>}
  </Page>;
}

function Files({ item }: { item: TemplateDetail }) {
  const [show, setShow] = useState(50);
  return <>
    <View className="gap-1 rounded-xl bg-grouped android:bg-card p-3">
      <Text className="text-base font-semibold text-foreground">{item.fileCount === 1 ? t("1 file") : t("{count} files", { count: item.fileCount })} · {bytesText(item.byteSize)}</Text>
      {item.files.slice(0, show).map(file => {
        const { name, escaped } = reviewFile(file, cleanName);
        return <View key={file}>
          <Text className={secondary}>{name || t("Hidden filename")}</Text>
          {escaped !== undefined && <Text className="text-base text-destructive">{t("Check this filename for hidden or unusual characters.")} {escaped}</Text>}
        </View>;
      })}
      {item.files.length > show && <Button quiet label={t("Show more files")} onPress={() => setShow(show + 50)} />}
    </View>
    <Text className={secondary}>{t(copyNotice)}</Text>
  </>;
}

/** Without a workspace the server looks in all of the person's, and says in which one it is. */
function Details({ id, workspace, library, created, close }: Props & { id: string }) {
  const { templates } = useClient(library), { share } = useData(), addressed = useTemplateAccess(library, true, "template-address");
  const { value, problem, refresh } = useTemplateRead(useCallback((signal: AbortSignal) => templates.get(id, { workspaceId: workspace, signal }), [id, templates, workspace]));
  const workspaceId = workspace ?? value?.workspaceId, [queue] = useState(coverQueue);
  const [edit, setEdit] = useState(false), [remove, setRemove] = useState(false), [name, setName] = useState<string>();
  const write = useTemplateWrite(randomUUID);
  const [retained, setRetained] = useState(false);
  if (retained) return <Page title={t("Template removed")}>
    <Text accessibilityRole="alert" className="text-base text-foreground">{t(retainedNotice)}</Text>
    <Button label={t("Done")} onPress={close} />
  </Page>;
  if (!value) return <Page title={t("Template")}><Loading problem={problem} retry={refresh} /></Page>;
  if (edit) return <Editor item={value} library={library} workspaceId={workspaceId} close={() => setEdit(false)} done={() => { setEdit(false); refresh(); }} />;
  const title = name ?? cleanName(value.title, 120), card = templateCard(value, workspaceId ?? "");
  return <Page title={t("Template")}>
    <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">{cleanName(value.title, 120)}</Text>
    {card?.picture.cover && <Cover library={library} artifact={card.picture} queue={queue} round={0} />}
    <Text className={secondary}>{[card ? madeBy(card).line : t(scopes[value.scope]), ...value.capabilities].join(" · ")}</Text>
    {value.description ? <Text className="text-base text-foreground">{value.description}</Text> : null}
    {value.instructions ? <View className="gap-1">
      <Text className="text-base font-medium text-foreground">{t("How to customize")}</Text>
      <Text className={secondary}>{value.instructions}</Text>
    </View> : null}
    <Files item={value} />
    <Field label={t("New artifact name")} value={title} set={setName} busy={write.busy} />
    {write.problem && <Problem text={write.problem} />}
    <Button label={t("Create private copy")} busy={write.busy} disabled={!title.trim()} onPress={() =>
      void write.run({ title }, (requestId, signal) => templates.use(id, { title: title.trim(), requestId }, { workspaceId, signal }), copy => created(copy, value.kind))} />
    {/* Nobody else can open a personal one. */}
    {addressed && value.scope !== "personal" && <Button quiet label={t("Share")} onPress={() => share(cleanName(value.title, 120), `${library.baseUrl}/#templates/${encodeURIComponent(id)}`)} />}
    {value.canManage && <>
      <Button quiet label={t("Edit template")} disabled={write.busy} onPress={() => setEdit(true)} />
      <Button quiet label={t("Remove template")} disabled={write.busy} onPress={() => setRemove(true)} />
      <Alert open={remove} danger title={t("Remove “{title}”?", { title: cleanName(value.title, 120) })} message={t(removalNotice(value.scope))} action={t("Remove")} onCancel={() => setRemove(false)}
        onAction={() => { setRemove(false); void write.run("remove", (_, signal) => templates.remove(id, { workspaceId, signal }), result => result.grantRetained ? setRetained(true) : close()); }} />
    </>}
  </Page>;
}

function Save({ slug, library, close }: Props & { slug: string }) {
  const { templates } = useClient(library);
  const { value, problem, refresh } = useTemplateRead(useCallback((signal: AbortSignal) => templates.source(slug, { signal }), [templates, slug]));
  return value ? <Editor source={{ slug, data: value }} item={value} library={library} workspaceId={value.workspaceId} close={close} done={close} />
    : <Page title={t("Save as template")}><Loading problem={problem} retry={refresh} /></Page>;
}

export function Field({ label, value, set, max = 120, multiline = max > 120, plain, busy }: { label: string; multiline?: boolean; /** No sentence: the keyboard changes nothing in it. */ plain?: boolean; value: string; set: (text: string) => void; max?: number; busy: boolean }) {
  return <View className="gap-1.5"><Text className={secondary}>{label}</Text>
    <TextInput accessibilityLabel={label} className={input} multiline={multiline} {...(plain && { autoCapitalize: "none", autoCorrect: false })} maxLength={max} value={value} onChangeText={set} editable={!busy} />
  </View>;
}

function Editor({ source, item, library, workspaceId, close, done }: Pick<Props, "library" | "close"> & {
  source?: { slug: string; data: TemplateSource }; item: TemplateDetail; workspaceId?: string; done: () => void;
}) {
  const { templates } = useClient(library);
  const [title, setTitle] = useState(cleanName(item.title, 120)), [description, setDescription] = useState(item.description.slice(0, 500));
  const [instructions, setInstructions] = useState(item.instructions.slice(0, 2000)), [scope, setScope] = useState<"personal" | "workspace">("personal");
  const [confirmed, setConfirmed] = useState(false);
  const agreement = source && (scope === "workspace" ? t("I’ve reviewed the files and agree to share them with {name}.", { name: source.data.workspaceName })
    : t("I’ve reviewed the files and embedded data."));
  const { busy, run, problem } = useTemplateWrite(randomUUID);
  const [discard, setDiscard] = useState(false), [leaving, setLeaving] = useState(false);
  const dirty = title !== cleanName(item.title, 120) || description !== item.description.slice(0, 500) || instructions !== item.instructions.slice(0, 2000);
  const allowLeaving = usePreventRemove(!leaving, cancel);
  function leave(action: () => void) {
    setLeaving(true);
    allowLeaving();
    action();
  }
  function cancel() {
    if (busy) return;
    if (dirty) setDiscard(true);
    else leave(close);
  }
  function save() {
    const changes = { title: title.trim(), description: description.trim(), instructions: instructions.trim() };
    if (!source) return void run(changes, (_, signal) => templates.update(item.id, changes, { workspaceId, signal }), () => leave(done));
    if (!confirmed) return;
    const body = { ...changes, slug: source.slug, versionId: item.versionId, scope, confirmFiles: true as const };
    void run(body, (requestId, signal) => templates.save({ ...body, requestId }, { workspaceId, signal }), () => leave(done));
  }
  return <Page title={t(source ? "Save as template" : "Edit template")}>
    <Field label={t("Template name")} value={title} set={setTitle} busy={busy} />
    <Field label={t("Description")} value={description} set={setDescription} max={500} busy={busy} />
    <Field label={t("Customization instructions")} value={instructions} set={setInstructions} max={2000} busy={busy} />
    {source && <>
      <Text className="text-base font-medium text-foreground">{t("Latest version of {title}", { title: cleanName(item.title, 120) })}</Text>
      <Files item={item} />
      {source.data.canPublishWorkspace && <Options values={["personal", "workspace"]} chosen={scope} choose={value => {
        if (!busy) { setConfirmed(false); setScope(value === "workspace" ? value : "personal"); }
      }} />}
      {scope === "workspace" && <Text className="text-base font-medium text-foreground">{t("New artifact for {name}", { name: source.data.workspaceName })}</Text>}
      <Text className={secondary}>{t(scope === "workspace" ? sharingWarning : privateNotice)}</Text>
      <Pressable accessible accessibilityRole="checkbox" accessibilityLabel={agreement} aria-checked={confirmed}
        disabled={busy} onPress={() => setConfirmed(previous => !previous)} className="min-h-12 flex-row items-center gap-3 rounded-2xl bg-grouped android:bg-card px-4 py-3 active:opacity-60">
        <View className={`size-6 items-center justify-center rounded-md border ${confirmed ? "border-primary bg-primary" : "border-border-field bg-card"}`}>
          {confirmed && <Icon name="check" size={20} color="primary-foreground" />}
        </View>
        <Text className="flex-1 text-base text-foreground">{agreement}</Text>
      </Pressable>
    </>}
    {problem && <Problem text={problem} />}
    <Button label={t(source ? "Save template" : "Save changes")} busy={busy} disabled={!title.trim() || Boolean(source && !confirmed)} onPress={save} />
    <Button label={t("Cancel")} quiet disabled={busy} onPress={cancel} />
    <Alert open={discard} title={t("Discard changes?")} message={t("Your edits to this template will be lost.")} action={t("Discard")} cancel={t("Keep editing")} danger
      onCancel={() => setDiscard(false)} onAction={() => { setDiscard(false); leave(close); }} />
  </Page>;
}
