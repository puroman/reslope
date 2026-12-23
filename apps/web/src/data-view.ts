import type { ArtifactDataDescription, ArtifactDataPage, ArtifactDataSnapshots } from "@reslope/contracts/artifact-data-http";

/** What an answer means for the panel. A refusal ends it; anything else that is not an answer may be tried again. */
export function outcome(status: number | undefined): "answered" | "refused" | "failed" {
  if (status === undefined) return "failed";
  return status >= 200 && status < 300 ? "answered" : [400, 401, 403, 404, 410].includes(status) ? "refused" : "failed";
}

export type RestoreProblem = "conflict" | "rules" | "quota" | "refused" | "failed";
/** Why a restore did not happen, or undefined when it did. */
export function restoreProblem(status: number | undefined): RestoreProblem | undefined {
  if (status === 409) return "conflict";
  if (status === 400) return "rules";
  if (status === 413) return "quota";
  const result = outcome(status);
  return result === "answered" ? undefined : result;
}

export const documentId = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const UNITS = [["MiB", 1024 ** 2], ["KiB", 1024], ["B", 1]] as const;
export function bytesLabel(bytes: number, locale: string) {
  const [unit, size] = UNITS.find(([, least]) => bytes >= least) ?? UNITS[2];
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / size)} ${unit}`;
}
export const valueSize = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

export const matching = (documents: ArtifactDataPage["documents"], filter: string) =>
  documents.filter(({ path }) => documentId(path).toLowerCase().includes(filter.trim().toLowerCase()));

export const visibleDocuments = ({ collections }: Pick<ArtifactDataDescription, "collections">) => collections.reduce((sum, { count }) => sum + count, 0);

export const earlierSnapshots = (history: ArtifactDataSnapshots | undefined) =>
  history?.snapshots.filter(({ generation }) => generation < history.generation) ?? [];
