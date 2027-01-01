import { actionsSchema } from "./artifact-actions";
import { parseCollectionPath, parseDocumentPath } from "@reslope/contracts/artifact-data";
import { z } from "zod";

const dataLevelSchema = z.enum(["view", "interact", "admin", "owner"]);
const ruleLevelSchema = z.enum([...dataLevelSchema.options, "self"]);
const selfSegment = "{self}";

export type DataLevel = z.infer<typeof dataLevelSchema>;

const rulePathSchema = z.string().max(1000).refine(path => {
  if (path === "") return true;
  const segments = path.split("/");
  return segments.length <= 16 && segments.every((segment, index) => {
    if (segment === selfSegment) return index === segments.length - 1;
    return segment.length > 0 && segment.length <= 200 &&
      segment !== "." && segment !== ".." && !/[^A-Za-z0-9_.~:@+-]/.test(segment);
  });
}, "Expected a data path prefix with at most 16 segments and a terminal {self} selector, if used.");

const dataRuleSchema = z.strictObject({
  path: rulePathSchema,
  read: ruleLevelSchema.optional(),
  write: ruleLevelSchema.optional(),
});

export type DataRule = z.infer<typeof dataRuleSchema>;

const rulesSchema = z.array(dataRuleSchema).max(64).superRefine((rules, ctx) => {
  const selectors = new Set<string>();
  const selfParents = new Set<string>();

  for (const [index, rule] of rules.entries()) {
    if (selectors.has(rule.path)) {
      ctx.addIssue({ code: "custom", path: [index, "path"], message: "Duplicate rule selector." });
    }
    selectors.add(rule.path);

    const separator = rule.path.lastIndexOf("/");
    if (rule.path.slice(separator + 1) === selfSegment) {
      selfParents.add(separator === -1 ? "" : rule.path.slice(0, separator));
      continue;
    }
    for (const action of ["read", "write"] as const) {
      if (rule[action] === "self") {
        ctx.addIssue({ code: "custom", path: [index, action], message: "The self level requires a {self} selector." });
      }
    }
  }

  for (const [index, rule] of rules.entries()) {
    if (!selfParents.has(rule.path)) continue;
    for (const action of ["read", "write"] as const) {
      if (rule[action] === undefined) {
        ctx.addIssue({ code: "custom", path: [index, action], message: "A parent rule beside a {self} selector must set both read and write." });
      }
    }
  }
});

const json = z.json();
const artifactConfigSchema = z.object({ publish: z.boolean().optional() }).catchall(json);

const roomTopicsSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_.-]{0,47}$/, "Expected a lowercase room topic of at most 48 characters."),
  dataLevelSchema,
).refine(topics => Object.keys(topics).length <= 16, "At most 16 room topics may be declared.");

const nonBlankString = z.string().regex(/\S/);
export const connectorNameSchema = nonBlankString;
const jsonObject = z.record(z.string(), json);

function dataPathSchema(kind: "collection" | "document") {
  const parse = kind === "collection" ? parseCollectionPath : parseDocumentPath;
  return z.string().refine(path => {
    try {
      parse(path);
      return true;
    } catch {
      return false;
    }
  }, `Expected an Artifact Data ${kind} path.`).describe(`An Artifact Data ${kind} path.`);
}

const documentPathSchema = dataPathSchema("document");
const into = z.union([
  documentPathSchema,
  z.strictObject({ collection: dataPathSchema("collection"), key: nonBlankString }),
]);

const fixedPath = z.string().regex(/^\/(?!\/)[^\\?#\s\x00-\x1f\x7f]*$/, "Expected an absolute path on the connector host.");
const fixedGet = {
  get: fixedPath,
  query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  into,
};

const catalogRead = z.union([
  z.strictObject(fixedGet),
  z.strictObject({ post: fixedPath, body: jsonObject, into })
    .describe("A fixed-body POST to a read operation supported by the connector type."),
]);

function requestMap<T extends z.ZodType>(request: T) {
  return z.record(nonBlankString, request).refine(requests => {
    const count = Object.keys(requests).length;
    return count >= 1 && count <= 8;
  }, "Declare between 1 and 8 requests per connector.").meta({ minProperties: 1, maxProperties: 8 });
}

export function connectorIntervalMs(value: string): number | undefined {
  const parts = /^([1-9][0-9]*)(m|h|d)$/.exec(value);
  if (!parts || parts[0] !== value) return;
  const unit = parts[2] === "m" ? 1 : parts[2] === "h" ? 60 : 1440;
  const minutes = Number(parts[1]) * unit;
  return minutes <= 7 * 1440 ? minutes * 60_000 : undefined;
}

export function isShortConnectorInterval(every: string): boolean {
  const interval = connectorIntervalMs(every);
  return interval !== undefined && interval < 10 * 60_000;
}

const every = z.string().regex(/^[1-9][0-9]*(m|h|d)$/)
  .refine(value => connectorIntervalMs(value) !== undefined, "Expected an interval from 1m to 7d.")
  .describe("An interval from 1m to 7d, in whole minutes (m), hours (h) or days (d).");
const run = dataLevelSchema.optional().describe("Minimum signed-in page data level required to run. Defaults to admin.");
export const LIVE_MODEL_DAILY_LIMITS = { calls: 50, tokens: 200_000 } as const;
export const linearIssueFields = ["identifier", "title", "state", "assignee", "priority", "attachments.url", "updatedAt"] as const;
const linearProjectRead = z.strictObject({
  project: z.string().trim().min(1).max(200),
  fields: z.array(z.enum(linearIssueFields)).min(1).max(linearIssueFields.length).optional(),
  into: z.union([documentPathSchema, z.strictObject({ collection: dataPathSchema("collection"), key: z.literal("identifier") })]),
});
export type LinearProjectRead = z.infer<typeof linearProjectRead>;

const connectorSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("posthog"),
    host: z.enum(["us.posthog.com", "eu.posthog.com"]),
    project: nonBlankString,
    every,
    run,
    requests: requestMap(z.strictObject({
      endpoint: nonBlankString,
      variables: jsonObject.optional(),
      into,
    })),
  }),
  z.strictObject({
    type: z.enum(["anthropic", "openai"]),
    every,
    run,
    requests: requestMap(z.strictObject({
      model: nonBlankString,
      prompt: nonBlankString,
      inputs: z.array(documentPathSchema).optional(),
      max_tokens: z.int().positive(),
      into: documentPathSchema,
    })),
  }),
  z.strictObject({
    type: z.enum(["revenuecat", "stripe", "github", "sentry", "notion", "slack"]),
    every,
    run,
    requests: requestMap(catalogRead),
  }),
  z.strictObject({
    type: z.literal("linear"),
    every,
    run,
    requests: z.union([requestMap(linearProjectRead), requestMap(catalogRead)]),
  }),
  z.strictObject({
    type: z.literal("google_docs"),
    every,
    run,
    requests: requestMap(z.strictObject({
      documentId: z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/)
        .describe("The document ID from a Google Docs URL."),
      into: documentPathSchema,
    })),
  }),
  z.strictObject({
    type: z.literal("http"),
    host: z.string().max(253)
      .regex(/^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/,
        "Expected a hostname without a scheme, port, or path."),
    auth: z.strictObject({
      header: z.string().regex(/^[!#$%&'*+.\^_`|~0-9A-Za-z-]+$/, "Expected an HTTP header name."),
      prefix: z.string().regex(/^[ -~]*$/, "Expected a printable HTTP header prefix.").optional(),
    }).optional(),
    every,
    run,
    requests: requestMap(z.strictObject({
      ...fixedGet,
      keep: z.array(nonBlankString).min(1),
    })),
  }),
]);

export const connectorsSchema = z.record(connectorNameSchema, connectorSchema)
  .refine(connectors => Object.keys(connectors).length <= 4, "Declare at most 4 connectors per artifact.")
  .meta({ maxProperties: 4, description: "Scheduled connector declarations. The artifact owner approves each connection." });

const sharingName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
export const personalSharingSchema = z.array(z.strictObject({
  collection: sharingName,
  target: sharingName.refine(name => name !== "data"),
  fields: z.array(sharingName).min(1).max(32).refine(fields => new Set(fields).size === fields.length),
})).max(16).refine(entries => new Set(entries.map(entry => entry.collection)).size === entries.length);

export const capabilityDeclarationSchema = z.object({
  db: z.object({ rules: rulesSchema.optional(), sharing: personalSharingSchema.optional(), actions: actionsSchema.optional() }).catchall(json).optional(),
  user: z.object({ scopes: z.array(z.enum(["profile", "email"])).optional() }).catchall(json).optional(),
  artifact: artifactConfigSchema.optional(),
  self: artifactConfigSchema.optional(),
  assets: z.object({ upload: z.enum(["interact", "admin"]).optional() }).catchall(json).optional(),
  room: json.optional(),
  connectors: connectorsSchema.optional(),
}).catchall(json);

export type CapabilityDeclaration = z.infer<typeof capabilityDeclarationSchema>;

export function declaresComments(declaration: CapabilityDeclaration): boolean {
  const value = declaration.comments;
  return value === "composer_only" || value === "full" ||
    (value !== null && typeof value === "object" && !Array.isArray(value) &&
      (value.mode === undefined || value.mode === "composer_only" || value.mode === "full"));
}

export function declaresDownloads(declaration: CapabilityDeclaration): boolean {
  const value = declaration.downloads;
  return value === true || (value !== null && typeof value === "object" && !Array.isArray(value));
}

export function declaresArtifact(declaration: CapabilityDeclaration): boolean {
  return Boolean(declaration.artifact || declaration.self);
}

/** The names a page may ask the reader for, without any of their settings. Names that always give null are left out. */
export function usedCapabilities(declaration: CapabilityDeclaration): string[] {
  const uses = {
    db: declaration.db, user: declaration.user, comments: declaresComments(declaration), downloads: declaresDownloads(declaration),
    alerts: declaration.alerts === true,
    artifact: declaresArtifact(declaration), connectors: Object.keys(declaration.connectors ?? {}).length,
  };
  return Object.entries(uses).filter(([, used]) => used).map(([name]) => name);
}

export function allowsArtifactPublish(declaration: CapabilityDeclaration): boolean {
  return declaresArtifact(declaration) && declaration.artifact?.publish !== false && declaration.self?.publish !== false;
}

const plannedCapabilities = new Set(["db", "user", "artifact", "self", "assets", "comments", "downloads", "alerts", "connectors"]);

export type CapabilityWarning =
  | { capability: string; code: "inert_capability" }
  | { capability: string; option: string; code: "inert_option" | "unrecognized_topics" }
  | { capability: "connectors"; option: string; code: "connector_interval_short"; message: string };

const knownOptions = new Map<string, string>([
  ["db", "rules"], ["user", "scopes"], ["artifact", "publish"], ["self", "publish"], ["assets", "upload"],
]);

export function validateCapabilityDeclaration(input: unknown): {
  declaration: CapabilityDeclaration;
  warnings: CapabilityWarning[];
} {
  const declaration = capabilityDeclarationSchema.parse(input);
  return { declaration, warnings: capabilityWarnings(declaration) };
}

export function capabilityWarnings(declaration: CapabilityDeclaration): CapabilityWarning[] {
  const warnings: CapabilityWarning[] = [];
  for (const [capability, config] of Object.entries(declaration)) {
    if (!plannedCapabilities.has(capability)) warnings.push({ capability, code: "inert_capability" });
    if (!config || typeof config !== "object" || Array.isArray(config)) continue;

    const option = knownOptions.get(capability);
    if (option) {
      for (const key of Object.keys(config)) {
        if (key !== option && !(capability === "db" && (key === "actions" || key === "sharing"))) warnings.push({ capability, option: key, code: "inert_option" });
      }
    }
    if (capability === "room" && "topics" in config && !roomTopicsSchema.safeParse(config.topics).success) {
      warnings.push({ capability, option: "topics", code: "unrecognized_topics" });
    }
  }
  const connectors = declaration.connectors;
  if (!connectors || typeof connectors !== "object" || Array.isArray(connectors)) return warnings;
  for (const [name, connector] of Object.entries(connectors)) {
    const every = connector?.every;
    if (typeof every !== "string" || !isShortConnectorInterval(every)) continue;
    warnings.push({
      capability: "connectors", option: name, code: "connector_interval_short",
      message: `Connector ${JSON.stringify(name)} refreshes every ${every}. Ask whether 10m or longer would work and use connectors.run() for on-demand updates. Frequent runs add load to the provider and the server.`,
    });
  }
  return warnings;
}


type LiveDeclaration = NonNullable<CapabilityDeclaration["connectors"]>[string];
export function isLinearProjectConnector(declaration: LiveDeclaration): declaration is
  Extract<LiveDeclaration, { type: "linear" }> & { requests: Record<string, LinearProjectRead> } {
  return declaration.type === "linear" && Object.values(declaration.requests).some(request => "project" in request);
}

export function connectorOAuthProvider(declaration: LiveDeclaration | undefined): "google" | "linear" | undefined {
  if (declaration?.type === "google_docs") return "google";
  if (declaration && isLinearProjectConnector(declaration)) return "linear";
}
