import type { BrowserAccount } from "@reslope/contracts/browser";
import { Banner, Button, Segmented, SettingsItem, SettingsRows } from "../design";
import { PageSection, pageColumn } from "../page-section";
import { useUi } from "../runtime";
import NewArtifactAccess, { useNewArtifactAccess } from "../sharing/new-artifact-access";
import { feedViews, type FeedView } from "../feed/controls";
import { useUsualView } from "../feed/use-feed-view";
import { useTheme, type ThemeMode } from "../theme";
import AppsAndTokens, { useAppsAndTokens } from "./apps-and-tokens";
import ClaimArtifacts, { useBrowserDrafts } from "./claim-artifacts";
import { FailedUploads } from "./package-jobs";
import { usePackageJobs } from "./use-package-jobs";

/** What `?tab=` has named over time, and the section that has it now. */
const SECTIONS: Record<string, string> = { sharing: "new-artifacts", tokens: "apps", connections: "apps", uploads: "uploads", claim: "browser" };

function Appearance() {
  const { t } = useUi(), { mode, setMode } = useTheme(), [view, setView] = useUsualView();
  return <PageSection id="appearance" title={t("Appearance")}>
    <SettingsRows><SettingsItem title={t("Theme")}>
      <Segmented aria-label={t("Theme")} value={mode} onValueChange={value => setMode(value as ThemeMode)}
        options={[{ value: "system", label: t("System") }, { value: "light", label: t("Light") }, { value: "dark", label: t("Dark") }]} />
    </SettingsItem>
    <SettingsItem title={t("Default layout")} description={t("For views where you have not chosen one.")}>
      <Segmented aria-label={t("Default layout")} value={view} onValueChange={value => setView(value as FeedView)} options={feedViews.map(([value, label]) => ({ value, label: t(label) }))} />
    </SettingsItem></SettingsRows>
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
