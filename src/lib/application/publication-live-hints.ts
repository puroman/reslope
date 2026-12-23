import { connectorOAuthProvider, connectorsSchema } from "@reslope/contracts/capabilities";
import { rbacQuery } from "@/lib/db";
import { readSiteConnectors } from "@/lib/site-connectors";
import { siteUrl } from "@/lib/sites";
import type { Site, Version } from "@/lib/types";

export interface LiveNextSteps {
  code: "live_setup";
  message: string;
  setupUrl: string;
  connectors: { name: string; host: string; state: "needs_key" | "needs_approval" }[];
}

const declares = (version: Version) =>
  Object.keys(connectorsSchema.safeParse(version.capabilities.connectors).data ?? {}).length > 0;

export async function liveNextSteps(site: Site, version: Version): Promise<LiveNextSteps | undefined> {
  if (!declares(version)) return;
  if (site.currentVersionId !== version.id) return;
  const status = await readSiteConnectors(rbacQuery, site.id);
  const pending = (status?.connectors ?? []).flatMap(({ name, host, state, declaration }) =>
    state === "needs_key" || state === "needs_approval"
      ? [{ name, host, state, provider: connectorOAuthProvider(declaration) }] : []);
  const connectors = pending.map(({ name, host, state }) => ({ name, host, state }));
  if (!connectors.length) return;
  const needs = new Set(pending.filter(connector => connector.state === "needs_key").map(connector => connector.provider));
  const steps = [
    ...(needs.has("google") ? ["choose Connect Google for Google Docs"] : []),
    ...(needs.has("linear") ? ["choose Connect Linear for Linear projects"] : []),
    ...(needs.has(undefined) ? ["store a key for key-based connectors"] : []),
    "approve any pending changes",
  ];
  const setup = "Give the owner the setup link to " + steps.join(", ") + ".";
  return {
    code: "live_setup",
    message: setup + " Never ask for a key in chat and never write one into a page. Until then the page keeps showing its stored data.",
    setupUrl: `${siteUrl(site.slug)}?panel=live`,
    connectors,
  };
}
