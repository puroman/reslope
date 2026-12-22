const LEVELS = new Set(["private", "team", "signed_in", "unlisted", "public", "passcode"]);

export function agentVisibility<T>(value: T, depth = 0): T {
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => agentVisibility(item, depth + 1)) as T;
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = agentVisibility(item, depth + 1);
  if (typeof out.access === "string" && LEVELS.has(out.access) && typeof out.visibility === "string") out.visibility = out.access;
  return out as T;
}
