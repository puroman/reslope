import { useEffect, useId, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { ArtifactDataRestore, ArtifactDataSnapshots } from "@reslope/contracts/artifact-data-http";
import { Button, ChoiceGroup, ChoiceItem, Dialog, Field, Select } from "@reslope/ui/design";
import { downloadBlobFile } from "@reslope/ui/reader/download";
import { useUi } from "@reslope/ui/runtime";
import { askData, DataPending, useData } from "./data-request";
import { earlierSnapshots, outcome, restoreProblem, type RestoreProblem } from "./data-view";

export type DataScope = { slug: string; versionId: string; level: "admin" | "owner" };

/** One request at a time. It ends with the component, or on `stop`. */
function useTransfer() {
  const active = useRef<AbortController>(null);
  const [pending, setPending] = useState(false);
  const stop = () => { active.current?.abort(); active.current = null; setPending(false); };
  useEffect(() => () => active.current?.abort(), []);
  async function transfer(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const mine = active.current = new AbortController();
    setPending(true);
    await work(mine.signal);
    if (active.current === mine) { active.current = null; setPending(false); }
  }
  return { pending, stop, transfer };
}

export function DataExport({ scope, collection, enabled, onRefused }: { scope: DataScope; collection?: string; enabled: boolean; onRefused: () => void }) {
  const { request, t } = useUi();
  const formatId = useId();
  const usual = collection ? "json" : "sqlite";
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<"sqlite" | "json">(usual);
  const [failed, setFailed] = useState(false);
  const { pending, stop, transfer } = useTransfer();
  function change(next: boolean) {
    stop();
    setFailed(false);
    setFormat(usual);
    setOpen(next);
  }
  const download = () => transfer(async signal => {
    setFailed(false);
    const query = new URLSearchParams({ version_id: scope.versionId, as_level: scope.level, format, ...(format === "json" && collection && { collection }) });
    const response = await askData(request, `/api/v1/artifacts/${encodeURIComponent(scope.slug)}/data/export?${query}`, signal);
    const result = outcome(response?.status);
    const file = result === "answered" ? await response!.blob().catch(() => null) : null;
    if (signal.aborted) return;
    if (result === "refused") return onRefused();
    if (!file) return setFailed(true);
    downloadBlobFile(file.slice(0, file.size, "application/octet-stream"), `${scope.slug}-data.${format}`);
    change(false);
  });
  return <Dialog open={open} onOpenChange={change} title={t("Export data")} description={t("Download the documents you can access.")}
    trigger={<Button size="sm" disabled={!enabled}><Download size={16} aria-hidden="true" />{t("Export data")}</Button>}
    footer={<>
      <Button onClick={() => change(false)}>{t("Cancel")}</Button>
      <Button variant="primary" disabled={pending} onClick={() => void download()}>
        <Download size={16} aria-hidden="true" />{t(pending ? "Preparing download…" : "Download")}
      </Button>
    </>}>
    <fieldset className="m-0 min-w-0 border-0 p-0 [&_[role=radio]]:-order-1" disabled={pending}>
      <legend id={formatId} className="mb-2 p-0 font-medium">{t("Format")}</legend>
      <ChoiceGroup aria-labelledby={formatId} value={format} onValueChange={value => setFormat(value === "json" ? "json" : "sqlite")}>
        {collection && <ChoiceItem value="json" disabled={pending} title={t("{collection} · JSON", { collection })} description={t("Export this collection.")} />}
        <ChoiceItem value="sqlite" disabled={pending} title={t("All accessible collections · SQLite")} description={t("Download a database file.")} />
      </ChoiceGroup>
    </fieldset>
    {failed && <p className="m-0 text-destructive" role="alert">{t("Could not export artifact data. Try again.")}</p>}
  </Dialog>;
}

const PROBLEMS: Record<Exclude<RestoreProblem, "refused">, string> = {
  conflict: "Live data changed. Select a snapshot again.",
  rules: "This snapshot is unavailable or restricted by the data rules.",
  quota: "Restoring this snapshot would exceed a storage limit.",
  failed: "Could not restore artifact data. Check the snapshot list before trying again.",
};

/** Puts an earlier snapshot back. It names the generation it replaces, so newer data is never overwritten unseen. */
export function DataRestore({ root, query, onRefused, onRestored }: { root: string; query: string; onRefused: () => void; onRestored: (generation: number) => void }) {
  const { t, locale, request } = useUi();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(0);
  const [problem, setProblem] = useState<keyof typeof PROBLEMS>();
  const cancel = useRef<HTMLButtonElement>(null);
  const { pending, transfer } = useTransfer();
  const { value: history, failed, retry } = useData<ArtifactDataSnapshots>(open ? `${root}/snapshots?${query}` : "", undefined, onRefused);
  const earlier = earlierSnapshots(history), ready = earlier.some(({ generation }) => generation === chosen);
  function change(next: boolean) {
    if (pending) return;
    setChosen(0);
    setProblem(undefined);
    if (next) retry();
    setOpen(next);
  }
  const restore = () => transfer(async signal => {
    setProblem(undefined);
    const response = await askData(request, `${root}/restore?${query}`, signal, JSON.stringify({ generation: chosen, if_generation: history!.generation }));
    const answer: ArtifactDataRestore | null = response?.ok ? await response.json().catch(() => null) : null;
    const trouble = response?.ok && !answer ? "failed" : restoreProblem(response?.status);
    if (signal.aborted) return;
    if (trouble === "refused") return onRefused();
    if (trouble === "conflict") { setChosen(0); retry(); }
    setProblem(trouble);
    if (!answer) return;
    setOpen(false);
    onRestored(answer.generation);
  });
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return <Dialog open={open} onOpenChange={change} alert initialFocus={cancel} title={t("Restore data")} description={t("Replace the live data with an earlier snapshot.")}
    trigger={<Button variant="ghost" size="sm">{t("Restore data")}</Button>}
    footer={<>
      <Button ref={cancel} disabled={pending} onClick={() => change(false)}>{t("Cancel")}</Button>
      <Button variant="danger" disabled={!ready || pending} onClick={() => void restore()}>{t(pending ? "Restoring data…" : "Restore data")}</Button>
    </>}>
    {!history ? <DataPending failed={failed} retry={retry} /> : !earlier.length ? <p role="status">{t("No earlier snapshots are available.")}</p>
      : <Field label={t("Snapshot")}>
        <Select value={chosen} onChange={event => setChosen(Number(event.target.value))} disabled={pending}>
          <option disabled value={0}>{t("Select a snapshot")}</option>
          {earlier.map(({ generation, updated_at }) => <option key={generation} value={generation}>{t("Generation {generation} · {time}", { generation, time: time.format(updated_at) })}</option>)}
        </Select>
      </Field>}
    {problem && <p className="m-0 text-destructive" role="alert">{t(PROBLEMS[problem])}</p>}
  </Dialog>;
}
