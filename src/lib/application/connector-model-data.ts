import { LIVE_MODEL_DAILY_LIMITS } from "@reslope/contracts/capabilities";
import type { ModelConnector } from "@/lib/connector-providers";
import { connectorDocumentPath } from "@/lib/connector-types";
import { createDataPolicy } from "@/lib/data/policy";
import { getDataStore } from "@/lib/data/store";
import { getVersion } from "@/lib/db-sites";
import type { Site } from "@/lib/types";

export async function readModelInputs(site: Site, declaration: ModelConnector): Promise<ReadonlyMap<string, unknown>> {
  const paths = new Set(Object.values(declaration.requests).flatMap(request => request.inputs ?? []));
  const inputs = new Map<string, unknown>();
  if (!paths.size) return inputs;
  const version = await getVersion(site.currentVersionId);
  if (!version || version.siteId !== site.id) throw new Error("Model connector version is unavailable");
  const policy = createDataPolicy({
    served: version.capabilities, current: version.capabilities, viewer: { level: "view" },
  });
  let bytes = 0;
  for (const input of paths) {
    const path = connectorDocumentPath(input);
    if (!policy.canCopy(path)) throw new Error("Model inputs must be readable by every artifact viewer");
    const document = await getDataStore().get(site.id, path);
    if (!document) throw new Error("Model connector input is missing");
    bytes += Buffer.byteLength(path) + Buffer.byteLength(JSON.stringify(document.data));
    if (bytes >= LIVE_MODEL_DAILY_LIMITS.tokens) throw new Error("Model inputs exceed the daily budget");
    inputs.set(path, document.data);
  }
  return inputs;
}
