import { useCallback } from "react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { Banner, Button, ButtonLink, Segmented, SettingsItem, SettingsRows } from "../design";
import { PageSection, pageColumn } from "../page-section";
import { answerInTime } from "../reader/site-data";
import { useUi } from "../runtime";
import NewArtifactAccess, { useNewArtifactAccess } from "../sharing/new-artifact-access";
import { useTheme, type ThemeMode } from "../theme";
import { useAccountLookup } from "./account-lookup";
import AppsAndTokens, { useAppsAndTokens } from "./apps-and-tokens";
import ClaimArtifacts, { useBrowserDrafts } from "./claim-artifacts";
import { FailedUploads } from "./package-jobs";
import { usePackageJobs } from "./use-package-jobs";

/** What `?tab=` has named over time, and the section that has it now. */
const SECTIONS: Record<string, string> = { sharing: "new-artifacts", tokens: "apps", connections: "apps", uploads: "uploads", claim: "browser" };

function Appearance() {
  const { t } = useUi(), { mode, setMode } = useTheme();
  return <PageSection id="appearance" title={t("Appearance")}>
    <SettingsRows><SettingsItem title={t("Theme")}>
      <Segmented aria-label={t("Theme")} value={mode} onValueChange={value => setMode(value as ThemeMode)}
        options={[{ value: "system", label: t("System") }, { value: "light", label: t("Light") }, { value: "dark", label: t("Dark") }]} />
    </SettingsItem></SettingsRows>
  </PageSection>;
}

/** Whether this person manages a workspace. Server administrators have Administration in their menu instead. */
function useManagesWorkspace(accountId: string | undefined) {
  const { json } = useUi();
  return useAccountLookup(accountId, useCallback(async () => {
    const { tenants } = await json<{ tenants: { id: string; role: string; disabledAt: number | null }[] }>("/api/v1/tenants", { signal: answerInTime() });
    return tenants.some(({ id, role, disabledAt }) => role === "admin" && !disabledAt && id !== "anonymous");
  }, [json]));
}

export default function Settings({ account: { user, isAdmin }, requested, onClaimed }: {
  account: BrowserAccount; requested: string | null; onClaimed: () => void;
}) {
  const { t, Link } = useUi();
  const opened = requested === null ? undefined : SECTIONS[requested];
  // The server keeps what a guest publishes private, and refuses them the artifacts of this browser.
  const member = user?.guest ? undefined : user?.id;
  const access = useNewArtifactAccess(member), apps = useAppsAndTokens(user?.id), drafts = useBrowserDrafts(member);
  const manages = useManagesWorkspace(isAdmin ? undefined : member), uploads = usePackageJobs(user?.id ?? null);
  const lookups = [access, apps, drafts, manages];
  return <div className={pageColumn}>
    {(uploads.unread || lookups.some(({ error }) => error !== undefined)) && <Banner tone="danger" announce="assertive"
      actions={<Button size="sm" onClick={() => { for (const { retry } of lookups) retry(); void uploads.refresh(); }}>{t("Try again")}</Button>}>
      {t("Some settings could not be loaded.")}</Banner>}
    <Appearance />
    {member && <NewArtifactAccess access={access} opened={opened === "new-artifacts"} />}
    {user && <AppsAndTokens access={apps} opened={opened === "apps"} />}
    <FailedUploads model={uploads} opened={opened === "uploads"} />
    {member && <ClaimArtifacts accountId={member} drafts={drafts} opened={opened === "browser"} onClaimed={onClaimed} />}
    {manages.value && manages.error === undefined && <PageSection id="workspace" title={t("Workspace")}><SettingsRows>
      <SettingsItem inline title={t("Members, roles and defaults")}><ButtonLink component={Link} size="sm" href="/tenants">{t("Manage")}</ButtonLink></SettingsItem>
    </SettingsRows></PageSection>}
  </div>;
}
