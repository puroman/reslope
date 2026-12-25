import { Plus } from "lucide-react";
import { useCallback, useState } from "react";
import { formatDate } from "@reslope/contracts/i18n";
import { Banner, Button, SettingsItem, SettingsItemSkeleton, SettingsRows, useConfirm } from "../design";
import CommandBlock from "../guide/command-block";
import { PageSection } from "../page-section";
import { useUi } from "../runtime";
import { useAccountLookup } from "./account-lookup";

type Token = { id: string; name: string; createdAt: number; lastUsedAt: number | null };
type App = { id: string; clientName: string; clientHost: string | null; scope: string; connectedAt: number; lastUsedAt: number | null };
type Entry = { path: string; name: string; title: string; details: string[]; lastUsedAt: number | null };

/** The token stands above the list, which can be off the screen when the button was pressed. */
function reveal(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "center" });
  node?.focus({ preventScroll: true });
}

/** Everything that can act as this person: connected apps, then personal tokens. */
export default function AppsAndTokens({ accountId, opened }: { accountId: string; opened?: boolean }) {
  const { t, json, locale } = useUi();
  const { confirm, prompt } = useConfirm();
  const apps = useAccountLookup(accountId, useCallback(async () => (await json<{ connections: App[] }>("/api/v1/me/connections")).connections, [json]));
  const tokens = useAccountLookup(accountId, useCallback(async () => (await json<{ tokens: Token[] }>("/api/v1/me/tokens")).tokens, [json]));
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [secret, setSecret] = useState<string>();
  const date = (at: number) => formatDate(at, locale);

  function access(scope: string) {
    const scopes = scope.split(/\s+/);
    return scopes.includes("session") ? t("Full access") : scopes.includes("artifacts:write") ? t("Read and change") : t("Read only");
  }
  const entries: Entry[] = [
    ...(apps.value ?? []).map(({ id, clientName, clientHost, scope, connectedAt, lastUsedAt }) => ({
      path: "connections/" + encodeURIComponent(id), name: clientName, title: clientHost ? clientName + " · " + clientHost : clientName, lastUsedAt,
      details: [t("App"), access(scope), t("Connected {date}", { date: date(connectedAt) })],
    })),
    ...(tokens.value ?? []).map(({ id, name, createdAt, lastUsedAt }) => ({
      path: "tokens/" + encodeURIComponent(id), name, title: name, lastUsedAt, details: [t("Token"), t("Created {date}", { date: date(createdAt) })],
    })),
  ];

  async function change(work: () => Promise<unknown>, failure: string) {
    setBusy(true);
    setError("");
    try { await work(); } catch { setError(failure); }
    setBusy(false);
    apps.retry();
    tokens.retry();
  }
  async function revoke({ path, name }: Entry) {
    if (!await confirm({ title: t("Revoke “{name}”?", { name }), description: t("It stops working at once. You can’t undo this."), confirmLabel: t("Revoke"), danger: true })) return;
    await change(() => json("/api/v1/me/" + path, { method: "DELETE" }), t("Could not revoke “{name}”. Try again.", { name }));
  }
  async function create() {
    const name = (await prompt({ title: t("New token"), label: t("Name"), required: true, confirmLabel: t("Create") }))?.trim().slice(0, 80);
    if (!name) return;
    await change(async () => setSecret((await json<{ token: string }>("/api/v1/me/tokens", { method: "POST", body: { name } })).token),
      t("Could not create the token. Try again."));
  }
  const unread = (lookup: typeof apps | typeof tokens, message: string) => lookup.status === "error"
    ? <SettingsItem inline title={message}><Button size="sm" onClick={lookup.retry}>{t("Try again")}</Button></SettingsItem>
    : !lookup.value && <SettingsItemSkeleton />;

  return <PageSection id="apps" title={t("Apps and tokens")} opened={opened} about={t("These can publish and read artifacts as you.")}>
    {error && <Banner announce="assertive" tone="danger">{error}</Banner>}
    <SettingsRows>
      {secret && <div role="status" tabIndex={-1} ref={reveal} className="token-secret grid gap-2 border-border px-4 py-3 outline-none not-last:border-b">
        <p className="m-0">{t("Copy this token now. It is shown only once.")}</p>
        <CommandBlock command={secret} copyLabel={t("Copy token")} />
        <Button size="sm" className="justify-self-start" onClick={() => setSecret(undefined)}>{t("Done")}</Button>
      </div>}
      {entries.map(entry => <SettingsItem inline key={entry.path} title={entry.title}
        description={[...entry.details, entry.lastUsedAt ? t("Last used {date}", { date: date(entry.lastUsedAt) }) : t("Never used")].join(" · ")}>
        <Button size="sm" disabled={busy} aria-label={t("Revoke “{name}”", { name: entry.name })} onClick={() => void revoke(entry)}>{t("Revoke")}</Button>
      </SettingsItem>)}
      {unread(apps, t("Could not load your apps."))}
      {unread(tokens, t("Could not load your tokens."))}
      {!secret && <SettingsItem>
        <Button variant="ghost" size="sm" className="-ms-2" disabled={busy} onClick={() => void create()}><Plus aria-hidden="true" />{t("New token")}</Button>
      </SettingsItem>}
    </SettingsRows>
  </PageSection>;
}
