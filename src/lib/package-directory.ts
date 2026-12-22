// Binds the package page in lib/viewing to the deployment's limits, design tokens and storage.
import { limits } from "@/lib/config";
import { BadRequestError } from "@/lib/errors";
import { standaloneTokens } from "@/lib/standalone-page";
import { getPublisher } from "@/lib/storage";
import { checkPackage, directoryPage } from "@/lib/viewing/package-directory";
import { translatorFor, type Translator } from "@reslope/contracts/i18n";
import { PACKAGE_ENTRY, type PackageFile, type PackageMeta } from "@reslope/contracts/package-contract";

export { packagePath } from "@/lib/viewing/package-directory";
const MAX_PAGE_BYTES = 4 * 1024 * 1024;

export const validatePackageEntries = (files: PackageFile[], directories: string[]) => checkPackage(files, directories, limits);

export async function writePackageDirectory(siteId: string, versionId: string, { files, directories }: PackageMeta, title: string, t: Translator = translatorFor("en")): Promise<void> {
  validatePackageEntries(files, directories);
  const page = Buffer.from(directoryPage(files, directories, title, standaloneTokens, t));
  if (page.byteLength > MAX_PAGE_BYTES) throw new BadRequestError("Generated directory exceeds its size budget");
  await getPublisher().writeFileToVersion(siteId, versionId, PACKAGE_ENTRY, page);
}
