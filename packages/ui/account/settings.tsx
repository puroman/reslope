import { useCallback } from "react";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { Button, ButtonLink, Segmented, SettingsItem, SettingsRows } from "../design";
import { PageSection, pageColumn } from "../page-section";
import { useUi } from "../runtime";
import NewArtifactAccess from "../sharing/new-artifact-access";
import { useTheme, type ThemeMode } from "../theme";
import { useAccountLookup } from "./account-lookup";
import AppsAndTokens from "./apps-and-tokens";
import ClaimArtifacts from "./claim-artifacts";
import { FailedUploads } from "./package-jobs";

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

/** The way to the workspace pages for people who manage one. Server administrators have Administration in their menu. */
function Workspace({ accountId }: { accountId: string }) {
  const { t, json, Link } = useUi();
  const managed = useAccountLookup(accountId, useCallback(async () => {
    const { tenants } = await json<{ tenants: { id: string; role: string; disabledAt: number | null }[] }>("/api/v1/tenants");
    return tenants.some(({ id, role, disabledAt }) => role === "admin" && !disabledAt && id !== "anonymous");
  }, [json]));
  if (managed.status !== "error" && !managed.value) return null;
  return <PageSection id="workspace" title={t("Workspace")}><SettingsRows>
    {managed.value ? <SettingsItem inline title={t("Members, roles and defaults")}>
      <ButtonLink component={Link} size="sm" href="/tenants">{t("Manage")}</ButtonLink>
    </SettingsItem> : <SettingsItem inline title={t("Could not check whether you manage a workspace.")}>
      <Button size="sm" onClick={managed.retry}>{t("Try again")}</Button>
    </SettingsItem>}
  </SettingsRows></PageSection>;
}

export default function Settings({ account: { user, isAdmin }, requested, onClaimed }: {
  account: BrowserAccount; requested: string | null; onClaimed: () => void;
}) {
  const opened = requested === null ? undefined : SECTIONS[requested];
  return <div className={pageColumn}>
    <Appearance />
    {user && <>
      <NewArtifactAccess accountId={user.id} opened={opened === "new-artifacts"} />
      <AppsAndTokens accountId={user.id} opened={opened === "apps"} />
    </>}
    <FailedUploads accountId={user?.id ?? null} opened={opened === "uploads"} />
    {user && <ClaimArtifacts accountId={user.id} opened={opened === "browser"} onClaimed={onClaimed} />}
    {user && !isAdmin && <Workspace accountId={user.id} />}
  </div>;
}
