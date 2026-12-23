import { useCallback, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, FileText, Folder } from "lucide-react";
import type { ArtifactDataDescription, ArtifactDataGet, ArtifactDataPage } from "@reslope/contracts/artifact-data-http";
import { Button, Chip, Input } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { DataPending, useData } from "./data-request";
import { DataExport, DataRestore, type DataScope } from "./data-transfer";
import { bytesLabel, documentId, matching, valueSize, visibleDocuments } from "./data-view";
import { ReaderPanel } from "./reader-panel";

const PAGE_SIZE = 25;
type Reader = { url: string; level: DataScope["level"]; onRefused: () => void };

function Row({ icon: Icon, label, detail, onClick }: { icon: typeof Folder; label: string; detail: string; onClick: () => void }) {
  return <li><Button variant="menu" className="reader-data-row" onClick={onClick}>
    <Icon size={16} aria-hidden="true" /><span>{label}</span><small>{detail}</small><ChevronRight size={16} aria-hidden="true" />
  </Button></li>;
}

function Overview({ description, onCollection }: { description: ArtifactDataDescription & { total_bytes: number }; onCollection: (path: string) => void }) {
  const { t, locale } = useUi();
  const { collections, limits, total_bytes } = description;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const usage = (name: string, used: string, limit: string) => <div><dt>{name}</dt><dd>{t("{used} of {limit}", { used, limit })}</dd></div>;
  return <>
    <section className="reader-data-usage">
      <h3>{t("Usage")}</h3>
      <dl>
        {usage(t("Visible documents"), number(visibleDocuments(description)), number(limits.max_documents))}
        {usage(t("Storage"), bytesLabel(total_bytes, locale), bytesLabel(limits.max_bytes, locale))}
      </dl>
    </section>
    <h3>{t("Collections")}</h3>
    {collections.length ? <ul className="reader-data-list">{collections.map(({ path, count }) => <Row key={path} icon={Folder} label={path}
      detail={t(count === 1 ? "{count} document" : "{count} documents", { count: number(count) })} onClick={() => onCollection(path)} />)}</ul>
      : <p>{t("No visible collections.")}</p>}
  </>;
}

/** Stays mounted while a document is open, so that going back finds the same page and filter. */
function Collection({ reader, path, count, open, onDocument }: { reader: Reader; path: string; count: number; open: boolean; onDocument: (path: string) => void }) {
  const { t, locale } = useUi();
  const [filter, setFilter] = useState("");
  const [cursors, setCursors] = useState<string[]>([]); // One for each page after the first.
  const summary = useRef<HTMLParagraphElement>(null);
  const restart = useCallback(() => setCursors([]), []);
  const cursor = cursors.at(-1);
  const turn = (next: string[]) => { setCursors(next); summary.current?.focus({ preventScroll: true }); };
  return <div hidden={!open}>
    <p ref={summary} tabIndex={-1}>{t(count === 1 ? "{count} visible document" : "{count} visible documents", { count: new Intl.NumberFormat(locale).format(count) })}</p>
    <Input type="search" aria-label={t("Filter documents on this page")} placeholder={t("Filter documents on this page")} value={filter} onChange={event => setFilter(event.target.value)} />
    <Page key={cursor} reader={reader} path={path} cursor={cursor} filter={filter} onDocument={onDocument} onExpired={cursor ? restart : undefined}
      pages={next => <nav className="reader-data-pages" aria-label={t("Document pages")}>
        <Button size="sm" disabled={!cursor} onClick={() => turn(cursors.slice(0, -1))}>{t("Previous")}</Button>
        <span>{t("Page {page}", { page: new Intl.NumberFormat(locale).format(cursors.length + 1) })}</span>
        <Button size="sm" disabled={!next} onClick={() => { if (next) turn([...cursors, next]); }}>{t("Next")}</Button>
      </nav>} />
  </div>;
}

function Page({ reader, path, cursor, filter, onDocument, onExpired, pages }: {
  reader: Reader; path: string; cursor?: string; filter: string; onDocument: (path: string) => void; onExpired?: () => void; pages: (next?: string | null) => ReactNode;
}) {
  const { t, locale } = useUi();
  const { value, failed, retry } = useData<ArtifactDataPage>(reader.url,
    JSON.stringify({ action: "list", path, limit: PAGE_SIZE, cursor, as_level: reader.level }), reader.onRefused, onExpired);
  if (!value) return <DataPending failed={failed} retry={retry} />;
  const documents = matching(value.documents, filter);
  return <>
    {documents.length ? <ul className="reader-data-list">{documents.map(document => <Row key={document.path} icon={FileText} label={documentId(document.path)}
      detail={bytesLabel(valueSize(document.data), locale)} onClick={() => onDocument(document.path)} />)}</ul>
      : <p role="status">{t(filter.trim() ? "No documents match the filter." : "No visible documents.")}</p>}
    {(value.cursor || cursor) && pages(value.cursor)}
  </>;
}

function Document({ reader, path }: { reader: Reader; path: string }) {
  const { t, locale } = useUi();
  const { value, failed, retry } = useData<ArtifactDataGet>(reader.url, JSON.stringify({ action: "get", path, as_level: reader.level }), reader.onRefused);
  if (!value) return <DataPending failed={failed} retry={retry} />;
  if (!value.document) return <p role="status">{t("This document is unavailable.")}</p>;
  const { data, updated_at } = value.document;
  return <>
    <p className="reader-data-path">{value.document.path}</p>
    <p>{t("{size} · Updated {time}", { size: bytesLabel(valueSize(data), locale), time: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(updated_at) })}</p>
    <h3>{t("Document value")}</h3>
    <pre>{JSON.stringify(data, null, 2)}</pre>
  </>;
}

/** Shows an artifact's stored data to those who manage it: the overview, then a collection, then a document. */
export function ReaderDataPanel({ scope, close }: { scope: DataScope; close: () => void }) {
  const { t } = useUi();
  const [refused, setRefused] = useState(false);
  const [collection, setCollection] = useState<string>();
  const [document, setDocument] = useState<string>();
  const [restored, setRestored] = useState<number>();
  const onRefused = useCallback(() => setRefused(true), []);
  const root = `/api/sites/${encodeURIComponent(scope.slug)}/data`;
  const version = new URLSearchParams({ version_id: scope.versionId }), query = `${version}&${new URLSearchParams({ as_level: scope.level })}`;
  const { value, failed, retry } = useData<ArtifactDataDescription>(`${root}?${query}`, undefined, onRefused);
  const description = !refused && typeof value?.total_bytes === "number" ? { ...value, total_bytes: value.total_bytes } : undefined;
  const selection = description?.collections.find(({ path }) => path === collection);
  const reader = { url: `${root}/read?${version}`, level: scope.level, onRefused };

  return <ReaderPanel close={close} closeLabel={t("Close Data")} place={JSON.stringify([collection, document, refused, restored])}
    title={!selection ? <>{t("Data")} <Chip>{t("Beta")}</Chip></> : document ? documentId(document) : selection.path}
    before={selection && <Button variant="ghost" size="sm" iconOnly aria-label={t(document ? "Back to documents" : "Back to collections")}
      onClick={() => document ? setDocument(undefined) : setCollection(undefined)}><ArrowLeft size={20} aria-hidden="true" /></Button>}
    footer={description && <>
      <DataExport key={selection?.path} scope={scope} collection={selection?.path} enabled={description.collections.length > 0} onRefused={onRefused} />
      {!selection && <DataRestore root={root} query={query} onRefused={onRefused} onRestored={generation => { setRestored(generation); retry(); }} />}
    </>}>
    {restored && !refused && <p role="status">{t("Data restored as generation {generation}.", { generation: restored })}</p>}
    {!description ? refused || value ? <p role="status">{t("Artifact data is unavailable in this view.")}</p> : <DataPending failed={failed} retry={retry} />
      : !selection ? <Overview description={description} onCollection={setCollection} />
      : <Collection key={selection.path} reader={reader} open={!document} path={selection.path} count={selection.count} onDocument={setDocument} />}
    {selection && document && <Document key={document} reader={reader} path={document} />}
  </ReaderPanel>;
}
