import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { translatorFor } from "@reslope/contracts/i18n";
import { UiProvider } from "@reslope/ui/runtime";
import { useSameViewer } from "../../apps/web/src/use-same-viewer";

const viewer = { userId: "sam" };
function Reader() {
  const request = useSameViewer(viewer);
  useEffect(() => { Object.assign(window, { read: async () => (await request("/api/v1/artifacts/board/data")).status }); }, [request]);
  return null;
}
createRoot(document.getElementById("root")!).render(<UiProvider t={translatorFor("en")} path={url => url}><Reader /></UiProvider>);
