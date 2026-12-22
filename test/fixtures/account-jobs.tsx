import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "../../apps/web/src/fonts.css";
import "../../apps/web/src/shell.css";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider, useSearchParams } from "react-router";
import { translatorFor } from "@reslope/contracts/i18n";
import { ConfirmProvider, LucideProvider, ToastRegion, TooltipProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import { ThemeProvider } from "@reslope/ui/theme";
import { PackageUploadHint } from "@reslope/ui/account/package-jobs";
import { usePackageJobs } from "@reslope/ui/account/use-package-jobs";
import { AccountPage } from "../../apps/web/src/account-page";
import { WelcomeNotice } from "../../apps/web/src/welcome-notice";
import { WorkspaceLayout } from "../../apps/web/src/workspace-layout";

const account = {
  oidcEnabled: true, isAdmin: false,
  user: { id: "sam", displayName: "Sam Rivera", email: "sam@example.org", avatarUrl: null },
};
const page = location.pathname === "/me/claim" ? "claim" : "account";
function Hint() {
  return <PackageUploadHint model={usePackageJobs("sam")} versionId="ver_one" />;
}
function Filter() {
  const [query, change] = useSearchParams();
  return <button onClick={() => { const next = new URLSearchParams(query); next.set("scope", "owned"); change(next); }}>Yours</button>;
}
const router = createBrowserRouter([{ path: "*", element: location.pathname === "/hint" ? <Hint /> : <>
  <WelcomeNotice />
  {location.pathname === "/filter" && <Filter />}
  <WorkspaceLayout account={account}>
    <AccountPage data={{ page, account, base: location.origin, locale: "en" }} />
  </WorkspaceLayout>
</> }]);

if (location.pathname !== "/blank") createRoot(document.getElementById("root")!).render(
  <UiProvider t={translatorFor("en")} path={url => url}>
    <ThemeProvider><LucideProvider><TooltipProvider><ToastRegion><ConfirmProvider>
      <RouterProvider router={router} />
    </ConfirmProvider></ToastRegion></TooltipProvider></LucideProvider></ThemeProvider>
  </UiProvider>,
);
