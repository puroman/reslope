import { isDeepStrictEqual } from "node:util";
import { actionDate, actionsSchema, type ActionRunRequest, type ArtifactAction } from "@reslope/contracts/artifact-actions";
import { parseDocumentPath } from "@reslope/contracts/artifact-data";

// Older versions could store arbitrary JSON in this formerly inert option.
export function activeActions(served: unknown, current: unknown): Record<string, ArtifactAction> {
  const visible = actionsSchema.safeParse(served);
  const active = current === served ? visible : actionsSchema.safeParse(current);
  if (!visible.success || !active.success) return {};
  return Object.fromEntries(Object.entries(visible.data).filter(([name, action]) =>
    Object.hasOwn(active.data, name) && isDeepStrictEqual(action, active.data[name])));
}

function accepts(field: NonNullable<ArtifactAction["input"]>[string], value: unknown) {
  if (value === undefined) return field.optional;
  if (field.type === "boolean") return typeof value === "boolean";
  if (field.type === "string") return typeof value === "string" && value.length <= (field.maxLength ?? 4096) &&
    (!field.format || actionDate.safeParse(value).success) && (!field.enum || field.enum.includes(value));
  return typeof value === "number" && (field.type === "number" || Number.isSafeInteger(value)) &&
    (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
}

export function resolveAction(action: ArtifactAction, viewerId: string, { input = {}, limit, cursor }: ActionRunRequest) {
  const fields = action.input ?? {};
  if (Object.keys(input).some(key => !Object.hasOwn(fields, key))) return { error: "Unknown action input field." };
  for (const [name, field] of Object.entries(fields)) {
    if (!accepts(field, input[name])) return { error: `Invalid or missing action input: ${name}.` };
  }
  const target = action.path.replaceAll("{self}", viewerId);
  if (action.operation === "list") return { action: "list" as const, path: target, limit, cursor };
  if (limit !== undefined || cursor !== undefined) return { error: "Pagination requires a list action." };
  let path = target;
  if (target.endsWith("/{id}")) {
    const id = input.id;
    if (typeof id !== "string" || id.includes("/")) return { error: "Expected one document ID." };
    try { path = parseDocumentPath(target.slice(0, -4) + id).path; }
    catch { return { error: "Invalid document ID." }; }
  }
  return action.operation === "get" ? { action: "get" as const, path } : { action: "set" as const, path, data: input };
}
