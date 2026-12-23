import { useEffect, useState } from "react";
import { Banner, Button, Chip } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { Connector, type Busy } from "./live-connector";
import { authorizationNotes } from "./live-view";
import { panelNote, ReaderPanel } from "./reader-panel";
import { useConnectors } from "./use-connectors";

/** Shows the owner which services feed an artifact, and lets them give, change or withdraw access. */
export function ReaderLivePanel({ slug, title, viewerId, initialGoogleResult, initialLinearResult, close }: {
  slug: string; title: string; viewerId: string | null; initialGoogleResult: string | null; initialLinearResult?: string | null; close: () => void;
}) {
  const { t } = useUi();
  const { value, problem, load, send, retry } = useConnectors(slug);
  const [busy, setBusy] = useState<Busy>();
  const [results, setResults] = useState({ google: initialGoogleResult, linear: initialLinearResult });
  const returned = Boolean(initialGoogleResult || initialLinearResult);
  useEffect(() => {
    if (!returned) return;
    const url = new URL(window.location.href);
    for (const name of ["google_docs", "__artifact_linear_oauth"]) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, "", url);
  }, [returned]);
  return <ReaderPanel className="reader-live-panel [&_h2]:flex-none" title={<>{t("Live")} <Chip>{t("Beta")}</Chip></>} closeLabel={t("Close Live")} close={close}
    after={<span className="min-w-0 flex-1 truncate text-end text-[13px]/[18px] text-(--color-text-secondary) sm:text-xs/4" title={title}>{title}</span>}>
    {authorizationNotes(results).map(({ tone, text }) => <Banner key={text} tone={tone} announce={tone === "danger" ? "assertive" : "polite"}>{t(text)}</Banner>)}
    {value?.connectors.map(connector => <Connector key={connector.name} connector={connector} declarationHash={value.declarationHash} viewerId={viewerId}
      busy={busy} setBusy={setBusy} load={load} send={send} onConnect={() => setResults({ google: null, linear: null })} onLater={close} />)}
    {value && !value.connectors.length && <p className={panelNote} role="status">{t("This artifact declares no connectors.")}</p>}
    {!value && !problem && <p className={panelNote} role="status">{t("Loading Live status…")}</p>}
    {problem === "unavailable" && <p className={panelNote} role="status">{t("Live is unavailable for this artifact.")}</p>}
    {problem === "failed" && <div>
      <p className={panelNote} role="alert">{t("Could not load the Live status.")}</p>
      <Button size="sm" onClick={retry}>{t("Retry")}</Button>
    </div>}
  </ReaderPanel>;
}
