import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { RailSearch, useFeedRail } from "@reslope/ui/feed/rail-header";
import { DisplayMenu } from "@reslope/ui/feed/view-switch";
import { Button } from "@reslope/ui/design";
import { AppHead, AppShell } from "../../apps/web/src/app-shell";
import { FixtureLocale } from "./ui-locale";

const account = { oidcEnabled: true, isAdmin: false, user: new URLSearchParams(location.search).has("signed-in") ? { id: "ann", displayName: "Ann Lee", avatarUrl: null, email: "ann@example.test" } : null };
function Screen() {
  const rail = useFeedRail();
  return <AppShell rail={rail} account={account} side={<RailSearch inputRef={rail.searchInputRef} value="" change={() => {}} />}><AppHead title="Artifacts" actions={account.user && <><DisplayMenu view="grid" setView={() => {}} sort="recent" setSort={() => {}} /><Button size="sm" iconOnly aria-label="Upload">+</Button></>} /></AppShell>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><RouterProvider router={createMemoryRouter([{ path: "/", element: <Screen /> }])} /></FixtureLocale>);
