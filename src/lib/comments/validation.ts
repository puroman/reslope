import { safeRelativePath } from "@/lib/storage";
import { createCommentSchema } from "@reslope/contracts/discussions/contracts";

export function parseCreateComment(input: unknown, packagePaths = false) {
  const parsed = createCommentSchema.parse(input);
  parsed.anchor.filePath = safeRelativePath(parsed.anchor.filePath, packagePaths ? "package" : "website");
  return parsed;
}
