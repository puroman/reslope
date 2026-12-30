import type { ComponentProps } from "react";
import type { PublicInstance } from "@reslope/contracts/instance";
import { CoverPreference } from "@reslope/ui/feed/cover-preference";
import { sha256Hex } from "./sha256";
import { CollectionView } from "@reslope/ui/collection";
import { useSearchParams } from "react-router";
import { AccountCluster } from "./app-shell";
import { LinkGone, NoAccess } from "./browser-pages";
import type { translator } from "./i18n";
import { mountedPath } from "./paths";
import { RouterLink } from "./router-link";
import { useWorkspaceAccount } from "./use-workspace-account";

const ArtifactLink = ({ slug, ...props }: ComponentProps<typeof RouterLink> & { slug: string }) => <RouterLink {...props} data-slug={slug} />;

export function Collection({ token, basename, t, instance }: {
  token: string; basename: string; t: ReturnType<typeof translator>; instance?: PublicInstance;
}) {
  const [params, navigate] = useSearchParams();
  const { account, refreshAuth } = useWorkspaceAccount(Boolean(instance?.signInEnabled));
  return <CoverPreference instance={account.loading || account.error ? undefined : instance} viewer={account.user ? sha256Hex(account.user.id) : undefined}>
    <CollectionView key={token} token={token} params={params} t={t} Link={RouterLink} SiteLink={ArtifactLink} homeHref="/"
      apiUrl={mountedPath(basename, `/api/v1/collections/${encodeURIComponent(token)}`)}
      accountSlot={<AccountCluster account={account} refreshAuth={refreshAuth} />}
      /* An empty folder is only shown to somebody who is signed in, also when the account cannot be read. */
      closed={state => state === "unavailable" ? <LinkGone t={t} />
        : !account.loading && <NoAccess title={t("Nothing here that you can open")} opens={t("Sign in with your account to open this folder.")}
          identity={state === "empty" && account.error ? { ...account, oidcEnabled: false } : account} basename={basename} t={t} />}
      setParams={(next, replace) => navigate(next, { replace, preventScrollReset: true })} />
  </CoverPreference>;
}
