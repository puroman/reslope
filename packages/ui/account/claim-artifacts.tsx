import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../cn";
import { Banner, Button, ButtonLink, SettingsItem, SettingsPage, SettingsRows } from "../design";
import { useUi } from "../runtime";
import { useAccountLookup } from "./account-lookup";
import { bannerFrame } from "./classes";
import { AUTH_CHANGE_KEY } from "./session-change";

type Props = { accountId: string | null; onClaimed: () => void };
type Destination = { id: string; name: string; disabledAt: number | null };
type Draft = { id: string; slug: string; title: string };
type Outcome = "saving" | "changed" | { added: number } | { error: string };

export default function ClaimArtifacts(props: Props) {
  const { t } = useUi();
  return <SettingsPage title={t("Add browser-created artifacts to my account")}>
    <div className={cn("claim-artifacts grid gap-3", bannerFrame)}><Transfer key={props.accountId} {...props} /></div>
  </SettingsPage>;
}

function Transfer({ accountId, onClaimed }: Props) {
  const { json, Link, t } = useUi();
  const [outcome, setOutcome] = useState<Outcome>();
  const pending = useRef(false);
  const lookup = useAccountLookup(accountId ?? "anonymous", useCallback(async () => {
    const [drafts, preferences] = await Promise.all([
      json<{ sites: Draft[] }>("/api/me/adopt"),
      json<{ defaultTenant: Destination | null }>("/api/me/sharing/preferences"),
    ]);
    return { sites: drafts.sites, tenant: preferences.defaultTenant };
  }, [json]));
  useEffect(() => {
    function invalidate(event: StorageEvent) {
      if (event.key !== AUTH_CHANGE_KEY) return;
      pending.current = false;
      setOutcome("changed");
    }
    window.addEventListener("storage", invalidate);
    return () => { pending.current = false; window.removeEventListener("storage", invalidate); };
  }, []);

  async function submit(tenantId: string, siteIds: string[]) {
    if (!accountId || pending.current) return;
    pending.current = true;
    setOutcome("saving");
    try {
      const { adopted } = await json<{ adopted: number }>("/api/me/adopt", { method: "POST", body: { accountId, tenantId, siteIds } });
      if (!pending.current) return;
      setOutcome({ added: adopted });
      onClaimed();
    } catch (cause) {
      if (!pending.current) return;
      if (cause instanceof Error && "status" in cause && cause.status === 409) setOutcome("changed");
      else setOutcome({ error: cause instanceof Error ? cause.message : "Request failed" });
    } finally { pending.current = false; }
  }

  if (outcome === "changed") return <Banner tone="danger" announce="assertive"
    actions={<Button size="sm" onClick={() => window.location.reload()}>{t("Try again")}</Button>}>
    {t("The signed-in account changed. Reload before adding artifacts.")}</Banner>;
  if (typeof outcome === "object" && "added" in outcome) return <div className="claim-success">
    <Banner announce="polite" tone="success" actions={<ButtonLink component={Link} href="/?scope=owned" size="sm">{t("My sites")}</ButtonLink>}>
      {t("Added {n} artifacts to your account.", { n: outcome.added })}</Banner>
  </div>;
  const busy = outcome === "saving";
  const error = typeof outcome === "object" ? outcome.error : lookup.error;
  const warning = error && <Banner announce="assertive" tone="danger"
    actions={<Button disabled={busy} size="sm" onClick={() => { setOutcome(undefined); lookup.retry(); }}>{t("Try again")}</Button>}>
    {t(error)}</Banner>;
  if (!lookup.value) return warning || <Banner announce="polite">{t("Loading…")}</Banner>;
  const { sites, tenant } = lookup.value;
  if (!sites.length) return <Banner>{t("No unclaimed artifacts in this browser.")}</Banner>;
  return <>
    {warning}
    {tenant && !tenant.disabledAt ? <Banner
      title={t("These {n} artifacts were created in this browser before signing in.", { n: sites.length })}
      actions={<Button variant="primary" className="claim-submit" size="sm" disabled={busy} onClick={() => void submit(tenant.id, sites.map(site => site.id))}>
        {t(busy ? "Saving…" : "Confirm and add to my account")}</Button>}>
      {t("They will belong to your account and move to your default tenant: {name}.", { name: tenant.name })}</Banner>
    : <Banner tone="danger">{t("Your default publishing tenant is unavailable. Contact an administrator.")}</Banner>}
    <SettingsRows>{sites.map(({ slug, title }) => <SettingsItem key={slug} title={title} />)}</SettingsRows>
    <div className="flex justify-end"><ButtonLink href="/account" component={Link}>{t("Cancel")}</ButtonLink></div>
  </>;
}
