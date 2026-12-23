import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LucideProvider, TooltipProvider } from "@reslope/ui/design";
import VersionCell from "@reslope/ui/feed/site-version-cell";
import { UiProvider } from "@reslope/ui/runtime";

const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
/** Each request waits until the test answers it, in the order the test chooses. */
const waiting: ((official: number | null) => void)[] = [];
const request = () => new Promise<Response>(resolve => waiting.push(official => resolve(official === null
  ? new Response("", { status: 500 })
  : Response.json({
    canManage: true, officialRevision: official, officialVersionId: "v" + official,
    versions: Array.from({ length: official }, (_, i) => ({ number: i + 1, id: "v" + (i + 1), official: i + 1 === official, current: i + 1 === official })),
  }))));

function Row() {
  const [official, setOfficial] = useState(1);
  Object.assign(window, { waiting, refresh: setOfficial });
  return <VersionCell canManage request={request} SiteLink={({ slug: _slug, ...props }) => <a {...props} />}
    site={{ slug: "report", title: "Report", versionCount: official, officialVersionId: "v" + official, officialVersionNumber: official }} />;
}

createRoot(document.getElementById("root")!).render(<UiProvider t={words} path={path => path}>
  <LucideProvider><TooltipProvider><Row /></TooltipProvider></LucideProvider>
</UiProvider>);
