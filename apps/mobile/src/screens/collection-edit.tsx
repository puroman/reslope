import { cleanName } from "@reslope/connections/names";
import { MAX_FOLDER_NAME } from "@reslope/contracts/folders";
import { MAX_TAGS_PER_SITE, normalizeTag } from "@reslope/contracts/tag-format";
import { useState } from "react";
import { Text } from "react-native";
import { useData, type Folder, type Library } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Field, Page, Problem } from "@/screens/templates";

/** The room for the most tags, with a comma and a space after each. */
const longestTags = 1000;
const tagsIn = (text: string) => [...new Set(text.split(/[,\s]+/).flatMap(tag => normalizeTag(tag) ?? []))].slice(0, MAX_TAGS_PER_SITE);

/** The name and the tags of one of the person's collections. The server gets only what they changed. */
export function CollectionEdit({ library, folder: { id, name: before, tags: had = [] }, done }: { library: Library; folder: Pick<Folder, "id" | "name" | "tags">; done: () => void }) {
  const { changeFolder } = useData(), [name, setName] = useState(before), [text, setText] = useState(had.join(", "));
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
  async function save() {
    const next = cleanName(name), tags = tagsIn(text), changes = { ...(next !== before && { name: next }), ...(tags.join() !== had.join() && { tags }) };
    if (!Object.keys(changes).length) return done();
    setBusy(true);
    setProblem(undefined);
    const reason = await changeFolder(library, id, changes);
    setBusy(false);
    if (!reason) return done();
    setProblem(reason === "missing" ? t("“{name}” was deleted", { name: before }) : reason === "unreachable" ? t("No answer from {name}", { name: library.name }) : t("The server had a problem. Try again in a moment."));
  }
  return <Page title={t("Name and tags")}>
    <Field label={t("Collection name")} value={name} set={setName} max={MAX_FOLDER_NAME} busy={busy} />
    <Field label={t("Tags")} value={text} set={setText} max={longestTags} multiline={false} plain busy={busy} />
    <Text className="text-md/5.25 text-text-secondary">{t("Separate them with commas.")}</Text>
    {problem && <Problem text={problem} />}
    <Button label={t("Save")} busy={busy} disabled={!cleanName(name)} onPress={() => void save()} />
  </Page>;
}
