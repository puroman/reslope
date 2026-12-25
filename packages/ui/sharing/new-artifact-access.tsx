import { useCallback, useState } from "react";
import { accessAudiences, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { useAccountLookup } from "../account/account-lookup";
import { Banner, Button, Select, SettingsItem, SettingsItemSkeleton, SettingsRows, Switch } from "../design";
import { PageSection } from "../page-section";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import type { AccessAudience } from "./share-model";

type Defaults = { policy: SharingPolicy; tenantPolicy: SharingPolicy; inherited: boolean };
type Workspace = { id: string; disabledAt: number | null };
const PREFERENCES = "/api/v1/me/sharing/preferences";

/** Who can open what this person publishes from now on. A change is saved at once and touches nothing that exists. */
export default function NewArtifactAccess({ accountId, opened }: { accountId: string; opened?: boolean }) {
  const { t, json } = useUi(), words = useAudienceText();
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [saved, setSaved] = useState<Defaults>();
  const lookup = useAccountLookup(accountId, useCallback(async () => {
    const { defaultTenant: workspace } = await json<{ defaultTenant: Workspace | null }>(PREFERENCES);
    if (!workspace || workspace.disabledAt !== null) return null;
    return { workspace, defaults: await json<Defaults>(`${PREFERENCES}?tenantId=${encodeURIComponent(workspace.id)}`) };
  }, [json]));

  async function save(policy: SharingPolicy | null) {
    if (!lookup.value) return;
    setBusy(true);
    setError("");
    try {
      setSaved(await json<Defaults>(PREFERENCES, { method: "PUT", body: { tenantId: lookup.value.workspace.id, policy } }));
    } catch {
      // The change may have arrived, so what is shown comes from the server again.
      setSaved(undefined);
      setError(t("Could not save this setting. Check it and try again."));
      lookup.retry();
    }
    setBusy(false);
  }

  function rows() {
    // Without a certain answer there is no value: an old one could name fewer people than can really open a new artifact.
    if (!saved && lookup.status === "error") return <SettingsItem inline title={t("Could not load who can open new artifacts.")}>
      <Button size="sm" onClick={lookup.retry}>{t("Try again")}</Button>
    </SettingsItem>;
    if (!saved && lookup.status === "loading") return <><SettingsItemSkeleton /><SettingsItemSkeleton /></>;
    if (!lookup.value) return <SettingsItem title={t("Your workspace is not available. Contact an administrator.")} />;
    const { policy, tenantPolicy, inherited } = saved ?? lookup.value.defaults, { audience } = policy;
    const options: SharingPolicy["audience"][] = accessAudiences(true);
    if (!options.includes(audience)) options.push(audience);
    const reach = audience === "private" ? t("Only you and administrators.")
      : audience === "public" ? t("Anyone, and the public list shows them too.") : words.hint(audience as AccessAudience);
    return <>
      <SettingsItem title={t("Who can open them")} description={reach + " " + t("You can change it for each artifact in Share.")}>
        <Select variant="ghost" aria-label={t("Who can open new artifacts")} disabled={busy} value={inherited ? "inherit" : audience}
          onChange={({ target }) => void save(target.value === "inherit" ? null : { ...policy, audience: target.value as SharingPolicy["audience"] })}>
          <option value="inherit">{t("Workspace default: {level}", { level: words.label(tenantPolicy.audience) })}</option>
          {options.map(option => <option key={option} value={option}>{words.label(option)}</option>)}
        </Select>
      </SettingsItem>
      <SettingsItem inline title={t("Comments")} description={t("People who can open them can read and write comments.")}>
        <Switch aria-label={t("Allow comments on new artifacts")} disabled={busy} checked={policy.comments}
          onChange={({ target }) => void save({ ...policy, comments: target.checked })} />
      </SettingsItem>
    </>;
  }
  return <PageSection id="new-artifacts" title={t("New artifacts")} opened={opened}>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
    <SettingsRows aria-busy={busy || undefined}>{rows()}</SettingsRows>
  </PageSection>;
}
