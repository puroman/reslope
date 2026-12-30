import { useId, useState } from "react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { Banner, Button, Segmented, SettingsItem, SettingsRows, Switch } from "../design";
import { useCoverPreference } from "../feed/cover-preference";
import { PageSection, pageColumn } from "../page-section";
import { useUi } from "../runtime";
import NewArtifactAccess, { useNewArtifactAccess } from "../sharing/new-artifact-access";
import { useTheme, type ThemeMode } from "../theme";
import AppsAndTokens, { useAppsAndTokens } from "./apps-and-tokens";
import ClaimArtifacts, { useBrowserDrafts } from "./claim-artifacts";
import { FailedUploads } from "./package-jobs";
import { usePackageJobs } from "./use-package-jobs";

/** What `?tab=` has named over time, and the section that has it now. */
const SECTIONS: Record<string, string> = { sharing: "new-artifacts", tokens: "apps", connections: "apps", uploads: "uploads", claim: "browser" };

export function CoverSetting() {
  const { t } = useUi(), { allowed, enabled, save } = useCoverPreference();
  const id = useId(), hint = useId();
  const [failed, setFailed] = useState(false);
  return <SettingsItem inline title={<label htmlFor={id}>{t("Illustrated covers")}</label>} description={<>
    <span id={hint}>{allowed
      ? t("Show illustrations when available in this library on this device. Turn off to see standard previews.")
      : t("Your administrator has turned off illustrated covers. Your library shows standard previews.")}</span>
    {failed && <span role="alert">{t("Could not save your choice on this device.")}</span>}
  </>}>
    <Switch id={id} aria-describedby={hint} disabled={!allowed} checked={enabled} onChange={event => setFailed(!save(event.target.checked))} />
  </SettingsItem>;
}

function Appearance() {
  const { t } = useUi(), { mode, setMode } = useTheme();
  return <PageSection id="appearance" title={t("Appearance")}>
    <SettingsRows>
      <SettingsItem title={t("Theme")}>
        <Segmented aria-label={t("Theme")} value={mode} onValueChange={value => setMode(value as ThemeMode)}
          options={[{ value: "system", label: t("System") }, { value: "light", label: t("Light") }, { value: "dark", label: t("Dark") }]} />
      </SettingsItem>
      <CoverSetting />
    </SettingsRows>
  </PageSection>;
}

export default function Settings({ account: { user }, requested, onClaimed }: {
  account: BrowserAccount; requested: string | null; onClaimed: () => void;
}) {
  const { t } = useUi();
  const opened = requested === null ? undefined : SECTIONS[requested];
  // The server keeps what a guest publishes private, and refuses them the artifacts of this browser.
  const member = user?.guest ? undefined : user?.id;
  const access = useNewArtifactAccess(member), apps = useAppsAndTokens(user?.id), drafts = useBrowserDrafts(member);
  const uploads = usePackageJobs(user?.id ?? null);
  const lookups = [access, apps, drafts];
  return <div className={pageColumn}>
    {(uploads.unread || lookups.some(({ error }) => error !== undefined)) && <Banner
      again={() => { for (const { retry } of lookups) retry(); void uploads.refresh(); }}>{t("Could not load some settings.")}</Banner>}
    {uploads.error && !uploads.unread && !uploads.jobs.length && <Banner tone="danger" announce="assertive"
      actions={<Button size="sm" onClick={() => window.location.reload()}>{t("Reload")}</Button>}>{t(uploads.error)}</Banner>}
    <Appearance />
    {member && <NewArtifactAccess access={access} opened={opened === "new-artifacts"} />}
    {user && <AppsAndTokens access={apps} opened={opened === "apps"} />}
    <FailedUploads model={uploads} opened={opened === "uploads"} />
    {member && <ClaimArtifacts accountId={member} drafts={drafts} opened={opened === "browser"} onClaimed={onClaimed} />}
  </div>;
}
