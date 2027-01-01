import { useEffect, useState } from "react";
import { isUsable, useData } from "@/data";
import { useLibraryLook } from "@/theme";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Loading } from "@/parts/loading";
import type { Destination } from "@/shortcuts";
import { ArtifactPage } from "./artifact";
import { useAttempt } from "./attempt";
import { SignInWaiting } from "./sign-in-waiting";

interface Props {
  resolve: (signal: AbortSignal) => Promise<Destination>;
  onBack: () => void;
  onCopies: () => void;
}

export function Shortcut({ resolve, onBack, onCopies }: Props) {
  const { accounts, allowsHttp } = useData();
  const [result, setResult] = useState<Destination>(), [turn, setTurn] = useState(0);
  const [reconnected, setReconnected] = useState(false);
  const retry = () => { setResult(undefined); setTurn(n => n + 1); };
  // Resolving again on sign-out closes a mounted web view. Never substitute accounts.current.
  const libraries = accounts.libraries;
  useLibraryLook(result?.state === "read" ? result.library : undefined);
  useEffect(() => {
    const end = new AbortController();
    void resolve(end.signal).catch(() => ({ state: "retry" } as const)).then(value => {
      if (end.signal.aborted) return;
      if (value.state !== "sign-in") setReconnected(false);
      setResult(value);
    });
    return () => end.abort();
  }, [resolve, libraries, allowsHttp, turn]);

  if (!result) return <Loading label={t("Opening shortcut…")} />;
  if (result.state === "read") {
    const { library, title, slug, kind, copyFirst, siteId, versionId } = result;
    if (!libraries.includes(library) || !isUsable(library, allowsHttp)) return <Loading label={t("Checking access…")} />;
    return <ArtifactPage key={library.id + "/" + siteId + "/" + slug} library={library} title={title} slug={slug} kind={kind}
      shortcut={{ siteId, versionId }} copyFirst={copyFirst} onBack={onBack} onLeave={onBack} onCopies={onCopies} />;
  }
  // Sign-in can succeed for a different account. Discard the completed browser attempt even
  // when React batches the transition and the result is still “sign in”.
  if (result.state === "sign-in") return <Reconnect key={turn} server={result.server} again={result.again} reconnected={reconnected}
    onReturn={() => { setReconnected(true); retry(); }} onBack={onBack} />;
  const text = result.state === "insecure" ? t("This server needs permission to use HTTP. Check your server settings.")
    : result.state === "invalid" ? t("Create a new shortcut from the artifact’s menu on this device.")
    : result.state === "missing" ? t("This artifact may have been removed or your access may have changed.")
    : t("Check your connection and try again.");
  return (
    <Centered icon="missing" title={t("Can’t open shortcut")} text={text}>
      {result.state !== "invalid" && <Button label={t("Try again")} onPress={retry} />}
      <Button quiet label={t("Back to library")} onPress={onBack} />
    </Centered>
  );
}

function Reconnect({ server, again, reconnected, onReturn, onBack }: Omit<Extract<Destination, { state: "sign-in" }>, "state"> & { reconnected: boolean; onReturn: () => void; onBack: () => void }) {
  const { checkServer } = useData(), { open, cancel, attempt } = useAttempt(onReturn);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const [end] = useState(() => new AbortController());
  useEffect(() => () => end.abort(), [end]);

  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const checked = await checkServer(server);
      if (end.signal.aborted) return;
      if ("found" in checked && checked.found.baseUrl === server) open(checked.found, again?.id);
      else setFailed(true);
    } catch { setFailed(true); } finally { setBusy(false); }
  };

  if (attempt?.problem) return <SignInWaiting address={server} problem={attempt.problem} busy={attempt.busy} onOpen={() => open(attempt.server, again?.id)} onCancel={cancel} />;
  return (
    <Centered icon="key" title={t("Sign in to open this shortcut")}
      text={failed ? t("Couldn’t reconnect to this server. Check your connection and try again.")
        : reconnected ? t("This shortcut belongs to a different account. Sign in with the account that created it.")
        : t("Use the account that created this shortcut on {server}.", { server })}>
      <Button label={t("Sign in")} busy={busy || attempt?.busy} onPress={() => void connect()} />
      <Button quiet label={t("Cancel")} onPress={onBack} />
    </Centered>
  );
}
