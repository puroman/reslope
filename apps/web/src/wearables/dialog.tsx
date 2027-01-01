import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { browserRandomId } from "@reslope/ui/browser-random-id";
import { Banner, Button, Checkbox, Dialog, Input, useConfirm } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { AccessDenied, Changed, filePicker, linkStore, wearableClient, type LinkedFile, type Saved, type Scope } from "./connection";
import { capacity, mergeActivities, parseWorkouts, type Activity, type Wearables } from "./model";

type Props = Scope & { request: typeof fetch; title: string; close: () => void; finalFocus?: RefObject<HTMLElement | null> };
type Review = { items: Activity[]; connect?: LinkedFile };
const pageSize = 50;

export function WearableDialog({ basePath, siteId, account, slug, versionId, request, title, close, finalFocus }: Props) {
  const { t, locale } = useUi(), { confirm } = useConfirm();
  const scope = useMemo(() => ({ basePath, siteId, account, slug, versionId }), [basePath, siteId, account, slug, versionId]);
  const client = useMemo(() => wearableClient(scope, request), [scope, request]);
  const input = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState<Saved>();
  const [handle, setHandle] = useState<LinkedFile | null>(null);
  const [storage, setStorage] = useState<ReturnType<typeof linkStore>>();
  const [review, setReview] = useState<Review>();
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<"reading" | "saving">();
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [retry, setRetry] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const picker = storage && filePicker();

  useEffect(() => {
    const task = new AbortController();
    controller.current = task;
    const { signal } = task;
    async function open() {
      try {
        const current = await client.load(signal);
        if (signal.aborted) return;
        try {
          const local = linkStore(window.indexedDB, scope, current.path);
          const file = await local.get(current.data.link);
          if (signal.aborted) return;
          setStorage(local);
          setHandle(file);
        } catch { setStorage(undefined); setHandle(null); }
        setSaved(current);
      } catch (error) {
        if (!signal.aborted) setProblem(error instanceof AccessDenied
          ? t("You need permission to read and write your personal data in this app.")
          : t("Could not load your wearable data. Check your connection or try again later."));
      }
    }
    void open();
    return () => task.abort();
  }, [client, scope, retry, t]);

  function failed(error: unknown) {
    setSaved(undefined);
    setReview(undefined);
    setHandle(null);
    setProblem(error instanceof Changed ? t("Your wearable data changed. Reload it before trying again.")
      : error instanceof AccessDenied ? t("Access has changed. Check your account and app permissions.")
      : t("Could not confirm the change. Reload your wearable data to check what was saved."));
  }

  async function preview(mode: File | "connect" | "refresh") {
    if (!saved || busy) return;
    const signal = controller.current?.signal;
    setBusy("reading");
    setNotice(undefined);
    setProblem(undefined);
    try {
      const connect = mode === "connect" && picker ? (await picker())[0] : undefined;
      const file = mode === "refresh" && handle ? await client.refresh(saved, handle, signal)
        : typeof mode !== "string" ? mode : await connect?.getFile();
      if (!file || signal?.aborted) return;
      const items = await parseWorkouts(file, signal);
      setReview({ items, connect });
      setSelected([]);
      setOffset(0);
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) return;
      if (error instanceof Changed || error instanceof AccessDenied) failed(error);
      else setProblem(t("Could not read workouts. Check file permissions and choose a valid Apple Health XML or CSV file."));
    } finally { setBusy(undefined); }
  }

  async function save(data: Wearables, message: string, connect?: LinkedFile) {
    if (!saved || busy) return;
    setBusy("saving");
    setProblem(undefined);
    setNotice(undefined);
    try {
      const current = await client.save(saved, data, controller.current?.signal);
      setSaved(current);
      setReview(undefined);
      setNotice(message);
      if (current.data.link && connect) {
        try {
          if (!storage) throw new Error("File storage unavailable.");
          await storage.set(current.data.link, connect);
          setHandle(connect);
        } catch {
          setHandle(null);
          setNotice(undefined);
          setProblem(t("Workouts saved. This browser couldn’t remember the file. Reconnect or import a file next time."));
        }
      } else if (!current.data.link && saved.data.link) {
        setHandle(null);
        await storage?.get(null).catch(() => setProblem(t("Disconnected. Clear this site’s browser storage to forget the local file handle.")));
      }
    } catch (error) { failed(error); }
    finally { setBusy(undefined); }
  }

  async function remove(disconnect: boolean) {
    if (!saved || !await confirm({
      title: t(disconnect ? "Disconnect this file?" : "Remove all imported workouts?"),
      description: t(disconnect ? "Refresh will stop on all devices. Your imported workouts will stay in this app."
        : "This clears the app’s wearable imports. Journal entries, shared results and earlier snapshots may remain."),
      confirmLabel: t(disconnect ? "Disconnect file" : "Remove workouts"), danger: true,
    })) return;
    await save(disconnect ? { ...saved.data, link: null } : { ...saved.data, activities: [] },
      t(disconnect ? "File disconnected" : "Imported workouts removed"));
  }

  const page = review?.items.slice(offset, offset + pageSize) ?? [];
  const picked = page.filter(item => selected.includes(item.id));
  const activities = mergeActivities(saved?.data.activities ?? [], picked);
  const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
  const sports = { Run: t("Running"), Cycle: t("Cycling"), Walk: t("Walking"), Swim: t("Swimming"),
    Hike: t("Hiking"), Row: t("Rowing"), Strength: t("Strength training"), Yoga: t("Yoga"), Other: t("Other") };

  return <Dialog open size="wide" title={t("Wearable data")} finalFocus={finalFocus} closeDisabled={busy === "saving"}
    onOpenChange={open => { if (!open && busy !== "saving") close(); }}
    footer={review && saved && <>
      <Button disabled={!!busy} onClick={() => setReview(undefined)}>{t("Cancel")}</Button>
      <Button variant="primary" busy={busy === "saving"} disabled={!!busy || !picked.length || activities.length > capacity}
        onClick={() => void save({ activities, link: review.connect ? browserRandomId() : saved.data.link },
          t(review.connect ? "File connected and workouts saved" : "Workouts saved"), review.connect)}>
        {t(review.connect ? "Connect and import" : "Import selected")}
      </Button>
    </>}>
    {problem && <Banner tone="danger" announce="assertive" again={saved ? undefined : () => { setProblem(undefined); setRetry(value => value + 1); }}>{problem}</Banner>}
    {notice && <Banner tone="success" announce="polite">{notice}</Banner>}
    {!saved && !problem && <span role="status">{t("Checking access…")}</span>}
    {saved && !review && <>
      <div className="grid gap-1">
        <strong>{handle ? t("File connected on this device") : saved.data.link ? t("File unavailable on this device") : t("No file connected")}</strong>
        <span>{t("{count} imported workouts in {app}", { count: saved.data.activities.length, app: title })}</span>
      </div>
      <div className="grid gap-2 text-sm text-(--color-text-secondary)">
        <span>{t("Choose the unzipped export.xml from Apple Health, or a CSV with the header sport,start,minutes. Include the time zone in each start time.")}</span>
        <span>{t("The file stays on this device. You choose which workouts to save each time.")}</span>
        <span>{picker ? t("Connect a file to refresh it here when you return. Nothing runs in the background.")
          : t("This browser can’t remember a file. Choose it again to update your workouts.")}</span>
      </div>
      <Input type="file" hidden ref={input} accept=".xml,.csv" aria-label={t("Workout file")} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void preview(file);
      }} />
      <div className="flex flex-wrap gap-2">
        {handle && <Button disabled={!!busy} onClick={() => void preview("refresh")}>{t("Refresh file")}</Button>}
        {picker && <Button disabled={!!busy} onClick={() => void preview("connect")}>{t(saved.data.link ? "Reconnect file" : "Connect file")}</Button>}
        <Button disabled={!!busy} onClick={() => input.current?.click()}>{t("Import file")}</Button>
      </div>
      {busy === "reading" && <span role="status">{t("Reading workouts on this device…")}</span>}
      <div className="flex flex-wrap gap-2">
        {saved.data.link && <Button variant="ghost" disabled={!!busy} onClick={() => void remove(true)}>{t("Disconnect")}</Button>}
        {!!saved.data.activities.length && <Button variant="ghost" disabled={!!busy} onClick={() => void remove(false)}>{t("Remove imports")}</Button>}
      </div>
    </>}
    {review && <>
      <div className="grid gap-2 text-sm">
        <strong>{t("Choose workouts for {app}", { app: title })}</strong>
        <span>{t("Save the source, sport, start time and minutes in your private app data. This app and its future versions can read and copy them when you open it. Only import into an app you trust.")}</span>
        <span>{t("Workouts with the same start time replace earlier imports.")}</span>
        {review.connect && <span>{t("Connecting remembers this file in this browser for your account and replaces any previous link for this app.")}</span>}
      </div>
      {activities.length > capacity && <Banner tone="warning">{t("Up to {count} workouts fit. Select fewer or remove previous imports.", { count: capacity })}</Banner>}
      <div className="grid max-h-64 gap-1 overflow-y-auto">
        {page.map(item => <label key={item.id} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <Checkbox disabled={!!busy} checked={selected.includes(item.id)} onChange={event => setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />
          <span>{sports[item.sport]} · {t("{count} min", { count: item.minutes })}<br />{format.format(new Date(item.start))} · {t(item.source === "csv" ? "CSV" : "Apple Health")}</span>
        </label>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!!busy} onClick={() => setSelected(picked.length === page.length ? [] : page.map(item => item.id))}>
          {t(picked.length === page.length ? "Clear selection" : "Select this page")}</Button>
        {review.items.length > pageSize && <>
          <Button size="sm" disabled={!!busy || !offset} onClick={() => { setSelected([]); setOffset(offset - pageSize); }}>{t("Newer")}</Button>
          <Button size="sm" disabled={!!busy || offset + pageSize >= review.items.length} onClick={() => { setSelected([]); setOffset(offset + pageSize); }}>{t("Older")}</Button>
        </>}
      </div>
    </>}
  </Dialog>;
}
