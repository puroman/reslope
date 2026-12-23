import * as real from "@/lib/authorized-commit";

export async function commitAuthorizedCreation(...args: Parameters<typeof real.commitAuthorizedCreation>) {
  const [site, version, audit] = args;
  if (audit?.authorizationRequest || !process.env.VITEST) return real.commitAuthorizedCreation(...args);
  const { insertSiteWithVersionForTests } = await import("./publication-fixtures");
  return insertSiteWithVersionForTests(await import("@/lib/db"), site, version, audit);
}

export async function commitAuthorizedVersion(...args: Parameters<typeof real.commitAuthorizedVersion>) {
  const [siteId, version, audit, expected] = args;
  if (audit?.authorizationRequest || !process.env.VITEST) return real.commitAuthorizedVersion(...args);
  const { addVersionForTests } = await import("./publication-fixtures");
  const { config } = await import("@/lib/config");
  return addVersionForTests(await import("@/lib/db"), config.dbDriver, siteId, version, audit, expected);
}
