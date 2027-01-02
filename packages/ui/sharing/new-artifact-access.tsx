import { useCallback, useState } from "react";
import { accessAudiences, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { useAccountLookup, type AccountLookup } from "../account/account-lookup";
import { Banner, Select, SettingsItem, SettingsItemSkeleton, SettingsRows, Switch } from "../design";
import { PageSection } from "../page-section";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { onlyHere } from "./only-here";
import { PREFERENCES, readNewArtifactPolicy, type Defaults } from "./new-artifact-policy";
import type { AccessAudience } from "./share-model";
import { unanswered } from "./sharing-request";

type Access = { sharedFolder: boolean } & NonNullable<Awaited<ReturnType<typeof readNewArtifactPolicy>>>;

/** What a choice here was made from. The answers to reading and to saving carry different extras. */
const decided = ({ workspace, own, policy }: Omit<Access, "sharedFolder">) =>
  [workspace.id, own?.inherited, own?.tenantPolicy.audience, own?.tenantPolicy.comments, policy.audience, policy.comments].join();

export function useNewArtifactAccess(accountId: string | undefined) {
  const { json } = useUi();
  return useAccountLookup<Access | null>(accountId, useCallback(async () => {
    const signal = answerInTime();
    const [next, { sharedFolders }] = await Promise.all([readNewArtifactPolicy(json, signal), json<{ sharedFolders: string[] }>("/api/v1/me/sharing/summary", { signal })]);
    return next && { ...next, sharedFolder: sharedFolders.length > 0 };
  }, [json]));
}

/** Who can open what this person publishes from now on. A change is saved at once and touches nothing that exists. */
export default function NewArtifactAccess({ access, opened }: { access: AccountLookup<Access | null>; opened?: boolean }) {
  const { t, json } = useUi(), words = useAudienceText();
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const { status, value } = access;

  async function save(shown: Access, policy: SharingPolicy | null) {
    setBusy(true);
    setError("");
    const elsewhere = t("This setting was changed somewhere else. Look at it and choose again.");
    let sent = false;
    try {
      // A shared library or another workspace may decide by now. The revision then covers a change of this default until it is saved.
      const signal = answerInTime(), latest = await readNewArtifactPolicy(json, signal);
      if (!latest || decided(latest) !== decided(shown)) {
        access.set(latest && { ...latest, sharedFolder: shown.sharedFolder });
        setError(elsewhere);
      } else {
        sent = true;
        const own = await json<Defaults>(PREFERENCES, { method: "PUT", body: { tenantId: shown.workspace.id, policy, expectedRevision: latest.own?.revision }, signal });
        access.set({ ...shown, own, policy: own.policy });
      }
    } catch (cause) {
      setError(sent && unanswered(cause) ? t("No answer from the server. The change may have been saved, so check it here.")
        : (cause as { status?: number }).status === 409 ? elsewhere : t("Could not save this setting. Try again."));
      access.retry();
    }
    setBusy(false);
  }

  function rows() {
    // Without a certain answer there is no value: an old one could name fewer people than can really open a new artifact.
    if (status !== "success") return <SettingsItemSkeleton />;
    if (!value) return <SettingsItem title={t("Your workspace is not available. Contact an administrator.")} />;
    const { policy, own, workspace, several, sharedFolder } = value, { audience } = policy;
    const options: SharingPolicy["audience"][] = accessAudiences(true);
    if (!options.includes(audience)) options.push(audience);
    const reach = audience === "private" ? t("Only you and administrators.")
      : audience === "public" ? t("Anyone, and the public list shows them too.") : words.hint(audience as AccessAudience);
    const about = [reach, t(own ? "You can change it for each artifact in Share." : "Your shared library decides this. To change it, run reslope folders share all."),
      sharedFolder && t("A shared collection decides for what goes into it.")].filter(Boolean).join(" ");
    return <>
      <SettingsItem title={several ? t("Who can open them in {workspace}", { workspace: workspace.name }) : t("Who can open them")} description={about}>
        {own ? <Select variant="ghost" aria-label={t("Who can open new artifacts")} disabled={busy} value={own.inherited ? "inherit" : audience}
          onChange={({ target }) => void save(value, target.value === "inherit" ? null : { ...policy, audience: target.value as SharingPolicy["audience"] })}>
          <option value="inherit">{t("Workspace default: {level}", { level: words.label(own.tenantPolicy.audience) })}</option>
          {options.map(option => <option key={option} value={option}>{words.label(option)}</option>)}
        </Select> : <span>{words.label(audience)}</span>}
      </SettingsItem>
      {own && !own.inherited && <SettingsItem inline title={t("Comments")} description={t(policy.comments ? "People who can open them can comment." : "Comments are off.")}>
        <Switch aria-label={t("Allow comments on new artifacts")} disabled={busy} checked={policy.comments}
          onChange={({ target }) => void save(value, { ...policy, comments: target.checked })} />
      </SettingsItem>}
    </>;
  }
  // Where nobody else can open anything there is nothing to choose.
  if (onlyHere() || access.error !== undefined && !error) return null;
  return <PageSection id="new-artifacts" title={t("New artifacts")} opened={opened}>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
    {access.error === undefined && <SettingsRows aria-busy={busy || undefined}>{rows()}</SettingsRows>}
  </PageSection>;
}
