import { isDeepStrictEqual } from "node:util";
import { ARTIFACT_FILE, artifactFileSchema, MAX_ARTIFACT_FILE_BYTES, type ArtifactFile } from "@reslope/contracts/artifact-file";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { BadRequestError } from "@/lib/errors";
import { safeRelativePath, type Publisher } from "@/lib/storage";

const refuse = (reason: string) => new BadRequestError(`${ARTIFACT_FILE}: ${reason}`);

/** What the stored files of a version say about themselves, or null without the file. */
export async function readArtifactFile(storage: Pick<Publisher, "sizeOf" | "read" | "stat">, siteId: string, versionId: string): Promise<ArtifactFile | null> {
  const size = await storage.sizeOf(siteId, versionId, ARTIFACT_FILE);
  if (size === null) return null;
  if (size > MAX_ARTIFACT_FILE_BYTES) throw refuse(`the file is larger than ${MAX_ARTIFACT_FILE_BYTES / 1024} KB`);
  let input: unknown;
  try {
    input = JSON.parse(Buffer.from(await storage.read(siteId, versionId, ARTIFACT_FILE)).toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw refuse("the file is not valid JSON");
    throw error;
  }
  const { data, error } = artifactFileSchema.safeParse(input);
  if (!data) throw refuse(error.issues.map(({ path, message }) => [path.join("."), message].filter(Boolean).join(": ")).join("; "));
  if (!data.icon) return data;
  const icon = safeRelativePath(data.icon);
  if (await storage.stat(siteId, versionId, icon) !== "file") throw refuse(`icon: ${data.icon} is not in the artifact`);
  return { ...data, icon };
}

/** What a version takes from its file. */
export async function versionDeclares(storage: Parameters<typeof readArtifactFile>[0], siteId: string, versionId: string, requested?: CapabilityDeclaration) {
  const file = await readArtifactFile(storage, siteId, versionId);
  return { name: file?.name, declared: { capabilities: declaredCapabilities(file, requested), icon: file?.icon } };
}

/** The file and the version never disagree, so a later edit cannot bring back an older declaration. */
function declaredCapabilities(file: ArtifactFile | null, requested?: CapabilityDeclaration): CapabilityDeclaration | undefined {
  if (!file?.capabilities) return requested;
  if (requested && !isDeepStrictEqual(requested, file.capabilities)) {
    throw refuse("the file declares other capabilities than this request. Change them in the file, or remove them from it");
  }
  return file.capabilities;
}
