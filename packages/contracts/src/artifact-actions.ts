import { z } from "zod";
import { parseCollectionPath, parseDocumentPath } from "./artifact-data";

const identifier = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
  .refine(name => !Object.hasOwn(Object.prototype, name) && name !== "prototype", "Reserved name.");
export const actionDate = z.iso.date();
const optional = z.boolean().optional();
const field = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("string"), optional, format: z.literal("date").optional(), maxLength: z.int().positive().max(4096).optional(),
    enum: z.array(z.string().max(4096)).min(1).max(32).optional() }),
  z.strictObject({ type: z.enum(["integer", "number"]), optional, min: z.number().optional(), max: z.number().optional() }),
  z.strictObject({ type: z.literal("boolean"), optional }),
]).refine(value => {
  if (value.type === "string") {
    const max = value.maxLength ?? 4096;
    return !(value.format && max < 10) && !value.enum?.some(item => item.length > max || (value.format && !actionDate.safeParse(item).success));
  }
  if (value.type === "boolean") return true;
  return value.min === undefined || value.max === undefined || value.min <= value.max;
}, "Inconsistent action field constraints.");

const declaration = z.strictObject({
  operation: z.enum(["create", "get", "list"]),
  description: z.string().max(300).optional(),
  path: z.string().max(1000),
  input: z.record(identifier, field).optional(),
}).superRefine(({ operation, path, input = {} }, ctx) => {
  const parts = path.split("/");
  const byId = parts.at(-1) === "{id}";
  const fields = Object.keys(input);
  if (fields.length > 32 || (operation !== "create" && fields.some(key => key !== "id" || !byId)) ||
      (byId && (input.id?.type !== "string" || input.id.optional))) {
    ctx.addIssue({ code: "custom", path: ["input"], message: "Use up to 32 create fields. A final {id} needs a required string id. Reads accept only that selector." });
  }
  if (operation === "create" && (!byId || !parts.includes("{self}"))) {
    ctx.addIssue({ code: "custom", path: ["path"], message: "Create needs a {self} segment and a final {id}." });
  }
  if (parts[0] === "data" && parts[1] === "users" && parts[2] !== "{self}") {
    ctx.addIssue({ code: "custom", path: ["path"], message: "Personal data requires data/users/{self}." });
  }
  try {
    if (byId && operation !== "list") parts[parts.length - 1] = "id";
    const resolved = parts.map(part => part === "{self}" ? "u_" + "x".repeat(22) : part).join("/");
    (operation === "list" ? parseCollectionPath : parseDocumentPath)(resolved);
  } catch {
    ctx.addIssue({ code: "custom", path: ["path"], message: "Invalid action data path or selector." });
  }
});

export const actionsSchema = z.record(identifier, declaration)
  .refine(actions => Object.keys(actions).length <= 16, "Declare at most 16 actions.")
  .meta({ maxProperties: 16, description: "Named Artifact Data operations. Use {self} for the caller and a final {id} for a document ID." });
export type ArtifactAction = z.infer<typeof declaration>;

export const actionRunRequest = z.strictObject({
  name: identifier,
  input: z.record(identifier, z.union([z.string(), z.number(), z.boolean()])).optional(),
  limit: z.int().min(1).max(1000).optional(),
  cursor: z.string().optional(),
});
export type ActionRunRequest = z.infer<typeof actionRunRequest>;
