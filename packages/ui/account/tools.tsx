import { SettingsPage, Banner, Button, ButtonLink } from "../design";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { useUi } from "../runtime";
import PackageJobs from "./package-jobs";
import type { PackageJobsModel } from "./use-package-jobs";
import PublishTokensCard from "./publish-tokens";
import ConnectedAppsCard from "./connected-apps";

export default function AccountTools({ auth, packageJobs, requested, loginHref }: {
  auth: BrowserAccount & { loading?: boolean };
  packageJobs: PackageJobsModel;
  requested: string | null;
  loginHref: string;
}) {
  const { t, Link } = useUi();
  const user = auth.user;
  const mySites = <ButtonLink component={Link} size="sm" href="/?scope=owned">{t("My sites")}</ButtonLink>;
  if (user && requested === "tokens") {
    const description = t("Terminal and agent sessions publish as you with a token, so a site is yours from the moment it is created. When publishing, the agent walks you through a one-time device authorization; revoking takes effect immediately.");
    return <SettingsPage actions={mySites} title={t("Publish tokens")} description={description}>
      <PublishTokensCard />
    </SettingsPage>;
  }
  if (user && requested === "connections") {
    const description = t("Applications such as ChatGPT connect to this server by signing in as you, without a token to paste. Disconnecting takes effect immediately; the application has to ask for your permission again.");
    return <SettingsPage actions={mySites} title={t("Connected applications")} description={description}>
      <ConnectedAppsCard />
    </SettingsPage>;
  }
  return <SettingsPage title={t("Upload tasks")} actions={user && mySites}
      description={t("You can leave this page. Processing continues in the background.")}>
      {auth.loading && !user && <Banner announce="polite">{t("Loading…")}</Banner>}
      {!auth.loading && !user && (
        <div className="account-signin-notice"><Banner actions={auth.oidcEnabled ? <Button size="sm" variant="primary" onClick={() => { window.location.assign(loginHref); }}>{t("Sign in")}</Button> : undefined}>
          {t("Sign in to manage publish tokens and connected applications.")}
        </Banner></div>
      )}
      <PackageJobs model={packageJobs} />
    </SettingsPage>;
}
