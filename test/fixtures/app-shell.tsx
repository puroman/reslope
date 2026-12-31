import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { RailSearch, useFeedRail } from "@reslope/ui/feed/rail-header";
import { DisplayMenu } from "@reslope/ui/feed/view-switch";
import { Button } from "@reslope/ui/design";
import { AppHead, AppShell } from "../../apps/web/src/app-shell";
import { FixtureLocale } from "./ui-locale";

const account = { oidcEnabled: true, isAdmin: false, user: new URLSearchParams(location.search).has("signed-in") ? { id: "ann", displayName: "Ann Lee", avatarUrl: null, email: "ann@example.test" } : null };
function Screen() {
  const rail = useFeedRail({ mobile: !location.search.includes("desktop-app") }), [search, setSearch] = useState("");
  return <AppShell rail={rail} account={account} side={account.user && <button>Inbox</button>} search={<RailSearch inputRef={rail.searchInputRef} value={search} change={setSearch} enter={rail.showResults} />}><AppHead title="Artifacts" actions={account.user && <><DisplayMenu view="small" setView={() => {}} sort="recent" setSort={() => {}} /><Button size="sm" iconOnly aria-label="Upload">+</Button></>} /><div className="app-scroll" tabIndex={-1}><a href="#report">Report</a></div></AppShell>;
}
createRoot(document.getElementById("root")!).render(<FixtureLocale locale="en"><RouterProvider router={createMemoryRouter([{ path: "/", element: <Screen /> }])} /></FixtureLocale>);
