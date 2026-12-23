import { appBasePath } from "@/lib/app-path";
import { limits } from "@/lib/config";
import * as submission from "@/lib/submission";
import type { UploadInput } from "@/lib/types";

export { detectEntry, extractDescription, resolveUploadTarget, type UploadDocumentTarget } from "@/lib/submission";
export const normalizeUpload = (input: UploadInput) => submission.normalizeUpload(input, { limits, mount: appBasePath() });
