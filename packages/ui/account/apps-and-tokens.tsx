import { Plus } from "lucide-react";
import { useCallback, useState } from "react";
import { formatDate } from "@reslope/contracts/i18n";
import { Banner, Button, Field, Segmented, SettingsItem, SettingsItemSkeleton, SettingsRows, useConfirm } from "../design";
import CommandBlock from "../guide/command-block";
import { PageSection } from "../page-section";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import { unanswered } from "../sharing/sharing-request";
import { useAccountLookup } from "./account-lookup";
import { power } from "./token-powers";

/** What a token may do with the artifacts of its person: everything they may, or only read. */
type Access = "full" | "read";
type Token = { id: string; name: string; createdAt: number; lastUsedAt: number | null; access: Access; scopes?: string[]; expiresAt?: number | null };
type App = { id: string; clientName: string; clientHost: string | null; scope: string; connectedAt: number; lastUsedAt: number | null };
/** `about` says what it is and since when, `powers` what it may do. */
type Entry = { path: string; name: string; title: string; about: string; powers: string; ends?: number | null; lastUsedAt: number | null };

/** The token stands above the list, which can be off the screen when the button was pressed. */
function reveal(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "center" });
  node?.focus({ preventScroll: true });
}

export function useAppsAndTokens(accountId: string | undefined) {
  const { json } = useUi();
  return useAccountLookup(accountId, useCallback(async () => {
    const signal = answerInTime();
    const [{ connections }, { tokens }] = await Promise.all([
      json<{ connections: App[] }>("/api/v1/me/connections", { signal }), json<{ tokens: Token[] }>("/api/v1/me/tokens", { signal })]);
    return { connections, tokens };
  }, [json]));
}

function AccessChoice({ onChoose }: { onChoose: (access: Access) => void }) {
  const { t } = useUi(), [access, setAccess] = useState<Access>("full");
  return <Field id="token-access" hint={access === "read" ? t("Reads the artifacts that you can read, and changes nothing.") : t("Reads, changes, shares and deletes artifacts as you.")}>
    <Segmented aria-label={t("Access of the token")} aria-describedby="token-access-hint" value={access} options={[{ value: "full", label: t("Full access") }, { value: "read", label: t("Read only") }]}
      onValueChange={next => { setAccess(next as Access); onChoose(next as Access); }} />
  </Field>;
}

/** Everything that can act as this person: connected apps, then personal tokens. */
export default function AppsAndTokens({ access, opened }: { access: ReturnType<typeof useAppsAndTokens>; opened?: boolean }) {
  const { t, json, locale } = useUi();
  const { confirm, prompt } = useConfirm();
  const [error, setError] = useState(""), [changing, setChanging] = useState(false), [secret, setSecret] = useState<{ id: string; token: string; name: string }>();
  const date = (at: number) => formatDate(at, locale), known = access.error === undefined;
  const busy = changing || access.status === "loading";

  function reach(scope: string) {
    const scopes = scope.split(/\s+/);
    return scopes.includes("session") ? t("Full access") : scopes.includes("artifacts:write") ? t("Read and change") : t("Read only");
  }
  const entries: Entry[] = access.value ? [
    ...access.value.connections.map(({ id, clientName, clientHost, scope, connectedAt, lastUsedAt }) => ({
      path: "connections/" + encodeURIComponent(id), name: clientName, title: clientHost ? clientName + " · " + clientHost : clientName, lastUsedAt,
      about: t("App, connected {date}", { date: date(connectedAt) }), powers: reach(scope),
    })),
    ...access.value.tokens.map(({ id, name, createdAt, lastUsedAt, access, scopes = [], expiresAt }) => ({
      path: "tokens/" + encodeURIComponent(id), name, title: name, lastUsedAt, ends: expiresAt,
      about: t("Token, created {date}", { date: date(createdAt) }), powers: [access === "read" && t("Read only"), ...scopes.map(scope => power(scope, t)?.title ?? scope)].filter(Boolean).join(", "),
    })),
  ] : [];

  async function change(work: () => Promise<unknown>, failure: string, lost: string) {
    setChanging(true);
    setError("");
    try { await work(); } catch (cause) { setError(unanswered(cause) ? t("No answer from the server.") + " " + lost : failure); }
    setChanging(false);
    access.retry();
  }
  async function revoke({ path, name, about }: Entry) {
    if (!await confirm({ title: t("Revoke “{name}”?", { name }), description: about + ". " + t("It stops working at once. You can’t undo this."), confirmLabel: t("Revoke"), danger: true })) return;
    // Whatever the server answers, nobody should copy this one any more.
    if (secret && path === "tokens/" + encodeURIComponent(secret.id)) setSecret(undefined);
    await change(() => json("/api/v1/me/" + path, { method: "DELETE", signal: answerInTime() }), t("Could not revoke “{name}”. Try again.", { name }), t("If “{name}” is still in the list, revoke it again.", { name }));
  }
  async function create() {
    let access: Access = "full";
    const name = (await prompt({ title: t("New token"), label: t("Name"), required: true, maxLength: 80, confirmLabel: t("Create"),
      choice: <AccessChoice onChoose={chosen => { access = chosen; }} /> }))?.trim();
    if (!name) return;
    const failure = t("Could not create the token. Try again.");
    await change(async () => {
      const made = await json<{ id: string; token: string; access?: Access }>("/api/v1/me/tokens", { method: "POST", body: { name, access }, signal: answerInTime() });
      // An older server, after a step back, ignores the choice and gives full access. Nobody gets such a token as one that only reads.
      if (access === "read" && made.access !== "read") {
        await json("/api/v1/me/tokens/" + encodeURIComponent(made.id), { method: "DELETE", signal: answerInTime() });
        return setError(failure);
      }
      setSecret({ name, id: made.id, token: made.token });
    }, failure, t("The token may have been created. Revoke it if you can’t copy it."));
  }

  if (!known && !secret && !error) return null;
  return <PageSection id="apps" title={t("Apps and tokens")} opened={opened} about={t("These use Reslope as you.")}>
    {error && <Banner announce="assertive" tone="danger">{error}</Banner>}
    {(known || secret) && <SettingsRows>
      {secret && <div role="status" tabIndex={-1} ref={reveal} className="token-secret grid gap-2 border-border px-4 py-3 outline-none not-last:border-b">
        <p className="m-0">{t("Copy the token for “{name}” now. It is shown only once.", { name: secret.name })}</p>
        <CommandBlock command={secret.token} copyLabel={t("Copy token")} />
        <Button size="sm" className="justify-self-start" onClick={() => setSecret(undefined)}>{t("Done")}</Button>
      </div>}
      {known && entries.map(entry => <SettingsItem inline key={entry.path} title={entry.title} description={[entry.about, entry.powers,
        entry.ends && t("Ends on {date}", { date: date(entry.ends) }), entry.lastUsedAt ? t("Last used {date}", { date: date(entry.lastUsedAt) }) : t("Never used")].filter(Boolean).join(" · ")}>
        <Button size="sm" disabled={busy} aria-label={t("Revoke “{name}”", { name: entry.name })} onClick={() => void revoke(entry)}>{t("Revoke")}</Button>
      </SettingsItem>)}
      {known && !access.value && <SettingsItemSkeleton />}
      {known && !secret && <SettingsItem>
        <Button variant="ghost" size="sm" className="-ms-2" disabled={busy} onClick={() => void create()}><Plus aria-hidden="true" />{t("New token")}</Button>
      </SettingsItem>}
    </SettingsRows>}
  </PageSection>;
}
