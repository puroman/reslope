import { CollectionView } from "@reslope/ui/collection";
import { useLocation, useSearchParams } from "react-router";
import { AccountCluster } from "./app-shell";
import { mountedPath, loginPath } from "./paths";
import { useWorkspaceAccount } from "./use-workspace-account";
import type { translator } from "./i18n";

import { RouterLink } from "./router-link";

export function Collection({ token, basename, t, signInEnabled }: {
  token: string; basename: string; t: ReturnType<typeof translator>; signInEnabled: boolean;
}) {
  const location = useLocation();
  const [params, navigate] = useSearchParams();
  const { account, refreshAuth } = useWorkspaceAccount(signInEnabled);
  const returnTo = mountedPath(basename, location.pathname + location.search + location.hash);
  return <CollectionView key={token} token={token} params={params} t={t} Link={RouterLink} homeHref="/"
    apiUrl={mountedPath(basename, `/api/v1/collections/${encodeURIComponent(token)}`)}
    loginUrl={mountedPath(basename, loginPath(returnTo))}
    accountSlot={<AccountCluster account={account} refreshAuth={refreshAuth} />}
    setParams={(next, replace) => navigate(next, { replace, preventScrollReset: true })} />;
}
