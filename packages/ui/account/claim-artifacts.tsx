import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { countText } from "@reslope/contracts/i18n";
import { Banner, Button, ButtonLink, SettingsItem, SettingsRows } from "../design";
import { PageSection } from "../page-section";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import { useAccountLookup } from "./account-lookup";
import { AUTH_CHANGE_KEY } from "./session-change";

type Destination = { id: string; name: string; disabledAt: number | null };
type Draft = { id: string; slug: string; title: string };
type Outcome = "saving" | "changed" | "failed" | { added: number };

export function useBrowserDrafts(accountId: string | undefined) {
  const { json } = useUi();
  return useAccountLookup(accountId, useCallback(async () => {
    const signal = answerInTime();
    const [{ sites }, { defaultTenant: tenant }] = await Promise.all([
      json<{ sites: Draft[] }>("/api/v1/me/adopt", { signal }),
      json<{ defaultTenant: Destination | null }>("/api/v1/me/sharing/preferences", { signal }),
    ]);
    return { sites, tenant };
  }, [json]));
}

/** Artifacts made in this browser before signing in. Shown only when there are some. */
export default function ClaimArtifacts({ accountId, drafts, opened, onClaimed }: {
  accountId: string; drafts: ReturnType<typeof useBrowserDrafts>; opened?: boolean; onClaimed: () => void;
}) {
  const { json, Link, t } = useUi();
  const [outcome, setOutcome] = useState<Outcome>();
  const pending = useRef(false);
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
    if (pending.current) return;
    pending.current = true;
    setOutcome("saving");
    try {
      const { adopted } = await json<{ adopted: number }>("/api/v1/me/adopt", { method: "POST", body: { accountId, tenantId, siteIds }, signal: answerInTime() });
      if (!pending.current) return;
      setOutcome({ added: adopted });
      onClaimed();
    } catch (cause) {
      if (!pending.current) return;
      setOutcome((cause as { status?: number }).status === 409 ? "changed" : "failed");
      drafts.retry();
    } finally { pending.current = false; }
  }

  const section = (children: ReactNode) => <PageSection id="browser" title={t("Made in this browser")} opened={opened}>{children}</PageSection>;
  if (outcome === "changed") return section(<Banner tone="danger" announce="assertive"
    actions={<Button size="sm" onClick={() => window.location.reload()}>{t("Reload")}</Button>}>
    {t("The signed-in account changed. Reload before adding artifacts.")}</Banner>);
  if (typeof outcome === "object") return section(<div role="status" className="claim-success"><SettingsRows>
    <SettingsItem inline title={countText(t, outcome.added, "{n} artifact added to your library", "{n} artifacts added to your library")}>
      <ButtonLink component={Link} href="/?scope=owned" size="sm">{t("Open")}</ButtonLink>
    </SettingsItem>
  </SettingsRows></div>);
  if (drafts.error !== undefined || !drafts.value?.sites.length) return null;
  const { sites, tenant } = drafts.value, usable = tenant && !tenant.disabledAt;
  return section(<>
    {outcome === "failed" && <Banner announce="assertive" tone="danger">{t("Could not add them. Try again.")}</Banner>}
    <SettingsRows><SettingsItem inline title={countText(t, sites.length, "{n} artifact from before you signed in", "{n} artifacts from before you signed in")}
      description={<>{sites.map(site => site.title).join(", ")}. {usable ? t("They will belong to you, in the workspace {name}.", { name: tenant.name })
        : t("Your workspace is not available. Contact an administrator.")}</>}>
      {usable && <Button className="claim-submit" size="sm" disabled={outcome === "saving"} onClick={() => void submit(tenant.id, sites.map(site => site.id))}>
        {t("Add to library")}</Button>}
    </SettingsItem></SettingsRows>
  </>);
}
