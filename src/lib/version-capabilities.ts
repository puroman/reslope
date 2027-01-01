import { actionsSchema } from "@reslope/contracts/artifact-actions";
import { capabilityDeclarationSchema, capabilityWarnings, connectorsSchema, type CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { BadRequestError } from "@/lib/errors";
import { z } from "zod";

const capabilityDescription = "Version capability declaration. Omit to inherit (empty on first publish); {} clears; a supplied declaration replaces it.";

export const capabilityField = capabilityDeclarationSchema.optional().describe(capabilityDescription);

export const mcpCapabilityField = capabilityDeclarationSchema.extend({
  db: capabilityDeclarationSchema.shape.db.unwrap().extend({
    actions: z.record(z.string(), z.unknown()).pipe(actionsSchema).optional()
      .describe("Named create, get and list operations with typed inputs and {self} paths. See /for-agents.md."),
  }).optional(),
  connectors: z.record(z.string(), z.unknown()).pipe(connectorsSchema).optional()
    .describe("Live connector declarations: scheduled and on-demand requests with owner-held keys. Validated at publish; see /for-agents.md."),
}).optional().describe(capabilityDescription);

export function multipartCapabilities(form: FormData): CapabilityDeclaration | undefined {
  const values = form.getAll("capabilities");
  if (!values.length) return undefined;
  if (values.length !== 1 || typeof values[0] !== "string") {
    throw new BadRequestError("capabilities must be a single JSON object field");
  }
  let input: unknown;
  try { input = JSON.parse(values[0]); }
  catch { throw new BadRequestError("capabilities must contain valid JSON"); }
  return capabilityDeclarationSchema.parse(input);
}

export function versionCapabilities(capabilities: CapabilityDeclaration) {
  const warnings = capabilityWarnings(capabilities);
  return { capabilities, ...(warnings.length ? { capabilityWarnings: warnings } : {}) };
}
