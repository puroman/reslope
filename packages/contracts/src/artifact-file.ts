import { z } from "zod";
import { capabilityDeclarationSchema } from "./capabilities";

/** An optional file at the top of an artifact's folder. It travels with the files, so a copy elsewhere keeps what it says. */
export const ARTIFACT_FILE = "reslope.json";
export const MAX_ARTIFACT_FILE_BYTES = 64 * 1024;

const hostname = z.string().max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i, "Expected a host name such as api.example.com.");

// Other fields are ignored, so a file made for a newer server still works here.
export const artifactFileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  icon: z.string().max(1000).regex(/\.(?:png|svg|webp|jpe?g)$/i, "Expected the path of a PNG, SVG, WebP or JPEG file.").optional(),
  capabilities: capabilityDeclarationSchema.optional(),
  hosts: z.array(hostname).max(50).optional(),
});
export type ArtifactFile = z.infer<typeof artifactFileSchema>;
