import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { translatorFor } from "@reslope/contracts/i18n";
import { UiProvider, useUi } from "@reslope/ui/runtime";
import { AccountLanding } from "../../apps/web/src/account-page";
import { SessionGuard } from "../../apps/web/src/session-guard";
import { sha256Hex } from "../../apps/web/src/sha256";
import { useSameViewer } from "../../apps/web/src/use-same-viewer";
import { useWorkspaceAccount } from "../../apps/web/src/use-workspace-account";

const viewer = { userId: "sam" };
/** Sends as every screen does. */
function Writer() {
  const { request, json } = useUi();
  useEffect(() => {
    Object.assign(window, { save: async () => (await request("/api/v1/artifacts/board", { method: "PATCH", headers: { "x-kept": "1" } })).status,
      saveJson: () => json("/api/v1/me/folders", { method: "POST", body: {} }).then(() => 200, error => error.status) });
  }, [request, json]);
  return null;
}
function Reader() {
  const request = useSameViewer(viewer);
  useEffect(() => { Object.assign(window, { read: async () => (await request("/api/v1/artifacts/board/data")).status }); }, [request]);
  return <Writer />;
}
/** A page that asks by itself who is signed in, as a shared folder does. */
function SharedFolder() {
  const { account } = useWorkspaceAccount(true);
  return <p id="who">{account.loading ? "" : account.user?.id ?? "visitor"}</p>;
}
const screens = {
  "/folder": <SharedFolder />,
  "/library": <SessionGuard feedIdentityDigest={sha256Hex("sam")}><Writer /><p id="ready">Library</p></SessionGuard>,
  "/landing": <MemoryRouter><AccountLanding instance={undefined} /></MemoryRouter>,
};
createRoot(document.getElementById("root")!).render(<UiProvider t={translatorFor("en")} path={url => url}>{screens[location.pathname as keyof typeof screens] ?? <Reader />}</UiProvider>);
