import type { CapabilityDeclaration, DataLevel, DataRule } from "@reslope/contracts/capabilities";

type Action = "read" | "write";

const levelRank: Record<DataLevel, number> = { view: 0, interact: 1, admin: 2, owner: 3 };
const rootMinimum = { read: "view", write: "interact" } as const;
const privatePrefix = ["data", "users"];

function compileRules(rules: readonly DataRule[]) {
  return rules.map(({ path, read, write }) => {
    const prefix = path === "" ? [] : path.split("/");
    const depth = prefix.length;
    const self = prefix.at(-1) === "{self}";
    if (self) prefix.pop();
    return { prefix, depth, self, read, write };
  });
}

function matchesPrefix(segments: readonly string[], prefix: readonly string[]) {
  return prefix.every((segment, index) => segments[index] === segment);
}

function allowsByRules(
  rules: ReturnType<typeof compileRules>,
  segments: readonly string[],
  action: Action,
  level: DataLevel,
  viewerId: string | null | undefined,
): boolean {
  let minimum: DataLevel = rootMinimum[action];
  let minimumDepth = -1;
  for (const rule of rules) {
    const required = rule[action];
    if (required === undefined || rule.depth > segments.length || !matchesPrefix(segments, rule.prefix)) continue;

    if (rule.self && (!viewerId || segments[rule.prefix.length] !== viewerId)) return false;
    if (rule.depth > minimumDepth || (rule.depth === minimumDepth && !rule.self)) {
      minimum = required === "self" ? rootMinimum[action] : required;
      minimumDepth = rule.depth;
    }
  }
  return levelRank[level] >= levelRank[minimum];
}

export function createDataPolicy({ served, current, viewer }: {
  served: CapabilityDeclaration | null;
  current: CapabilityDeclaration | null;
  viewer: { level: DataLevel; viewerId?: string | null };
}) {
  const servedDb = served?.db;
  const currentDb = current?.db;
  const enabled = servedDb !== undefined && currentDb !== undefined;
  const servedRules = compileRules(servedDb?.rules ?? []);
  const currentRules = currentDb === servedDb ? undefined : compileRules(currentDb?.rules ?? []);
  const { level, viewerId } = viewer;

  function allows(path: string, action: Action): boolean {
    if (!enabled) return false;
    if (action === "write" && (!viewerId || level === "view")) return false;

    const segments = path.split("/");
    if (segments.length > privatePrefix.length && matchesPrefix(segments, privatePrefix) &&
        (!viewerId || segments[privatePrefix.length] !== viewerId)) return false;

    return allowsByRules(servedRules, segments, action, level, viewerId) &&
      (currentRules === undefined || allowsByRules(currentRules, segments, action, level, viewerId));
  }

  return {
    enabled,
    canRead: (path: string) => allows(path, "read"),
    canWrite: (path: string) => allows(path, "write"),
    canCopy: (path: string) => {
      const segments = path.split("/");
      const hasSelfGate = (rules: ReturnType<typeof compileRules>) => rules.some(rule =>
        rule.self &&
        rule.depth <= segments.length && matchesPrefix(segments, rule.prefix));
      return !matchesPrefix(segments, privatePrefix) && !hasSelfGate(servedRules) &&
        !(currentRules && hasSelfGate(currentRules)) && allows(path, "read");
    },
  };
}
