import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import type { TemplateScope, TemplateSummary } from "@reslope/contracts/templates";
import { z } from "zod";

const title = z.string().trim().min(1).max(120);
const requestId = z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/);
const identifier = z.string().min(1).max(200);
const text = {
  title, description: z.string().trim().max(500).default(""),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  instructions: z.string().trim().max(2000).default(""),
};
export const saveInput = z.strictObject({
  ...text, slug: identifier, versionId: identifier, requestId, confirmFiles: z.literal(true),
  scope: z.enum(["personal", "workspace"]).default("personal"),
});
export const useInput = z.strictObject({ title: title.optional(), requestId });
export const updateInput = z.strictObject({
  title, description: text.description.removeDefault(), aliases: text.aliases.removeDefault(), instructions: text.instructions.removeDefault(),
}).partial().refine(change => Object.keys(change).length > 0, "Specify at least one template field.");
export const searchInput = z.strictObject({
  q: z.string().trim().max(500).default(""), scope: z.enum(["builtin", "personal", "workspace"]).optional(),
  kind: z.enum(["folder", "single", "document"]).optional(), capability: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
});
export type Search = z.output<typeof searchInput>;
export type Save = z.output<typeof saveInput>;
export type Update = z.output<typeof updateInput>;

export function capabilityNames(declaration: CapabilityDeclaration) {
  const types = Object.values(declaration.connectors ?? {}).map(connector => connector.type);
  return [...new Set([...Object.keys(declaration), ...types])].sort();
}

export type Audience = { userId: string; workspaceId: string; workspaceName: string; canPublishWorkspace: boolean };
export function canManage(actor: Audience, scope: TemplateScope, creator: string) {
  return scope === "workspace" ? actor.canPublishWorkspace : scope === "personal" && actor.userId === creator;
}

const filler = new Set((
  "a an the by with as and or of on at in to from into out over through between about for that which " +
  "what where when why who how much does do did can could should would is are be was has have let please " +
  "i we you me us my our your it this these each new build make create design prepare need want help find use template templates turn plan planning show tell give get"
).split(" "));
const tokens = (value: string) => value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function terms(value: string) {
  return [...new Set(tokens(value).filter(word => !filler.has(word)).map(word => {
    // Inventory "goods" is a noun in its own right. Do not match the adjective "good".
    if (word === "goods") return word;
    if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
    return word.length > 3 && !/([siu]s|ics)$/.test(word) ? word.replace(/s$/, "") : word;
  }))];
}

/** Compare complete names first, including names composed entirely of common words. */
function score(item: TemplateSummary, words: string[], query: string) {
  const title = terms(item.title), aliases = item.aliases.map(terms);
  const description = terms(item.description), capabilities = terms(item.capabilities.join(" "));
  const matches: string[] = [];
  let rank = 0;
  for (const word of words) {
    const weight = title.includes(word) ? 6 : aliases.some(alias => alias.includes(word)) ? 5
      : capabilities.includes(word) ? 4 : description.includes(word) ? 2 : 0;
    if (weight) { rank += weight; matches.push(word); }
  }
  const names = [item.title, ...item.aliases].map(name => tokens(name).join(" "));
  if (query && names.includes(query)) {
    rank += 30;
    if (!matches.length) matches.push(query);
  } else if (rank && names.some(name => name.includes(" ") && (" " + query + " ").includes(" " + name + " "))) {
    rank += 8;
  }
  return { item: { ...item, matches }, rank };
}

export function searchTemplates(records: TemplateSummary[], input: Search) {
  const { q, kind, scope, capability, limit, offset } = input;
  const words = terms(q), query = tokens(q).join(" ");
  const results = records.filter(item =>
    (!kind || item.kind === kind) && (!scope || item.scope === scope) &&
    (!capability || item.capabilities.includes(capability.toLowerCase())))
    .map(item => score(item, words, query))
    .filter(result => !q || result.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.item.title.localeCompare(b.item.title) || a.item.id.localeCompare(b.item.id));
  return { total: results.length, templates: results.slice(offset, offset + limit).map(result => result.item) };
}

/** File review is still required. Look for known paths, recognizable keys and literal assignments. */
const environment = /(?:^|\/)[^/]*\.env(?:\.[^/]+)?$/i;
const configuration = /\.(?:ya?ml|toml|ini|conf|config|properties|sh)$/i;
const secretName = /(?:x[-_]?api[-_]?key|api[-_]?key|(?:access[-_]?|refresh[-_]?)?token|(?:client[-_]?)?secret|private[-_]?key|password|authorization)/.source;
// Quoted property names start a field, unlike the two string values of a conditional expression.
const field = "(?:(?:^|[,{])[ \\t]*[\"']" + secretName + "[\"']|(?<![\\w$-])" + secretName + ")";
// Cap work on long strings. An incomplete short value may be a placeholder split across reads.
const quoted = /[ \t]*([:=])[ \t]*(["'`])((?:\\[^\r\n]|(?!\2)[^\\\r\n]){1,512})(\2)?/.source;
const literal = new RegExp(field + quoted, "gim");
// Configuration files can also use a prefix like DB_PASSWORD and unquoted values.
const setting = /^[ \t]*(?:export[ \t]+)?(?:[a-z][\w-]{0,100}_)?/.source + secretName;
const assigned = new RegExp(setting + quoted, "gim");
const bare = new RegExp(setting + /[ \t]*[:=][ \t]*([^="'`\s,;#}\]]{1,512})/.source, "gim");
const placeholder = /^(?:null|undefined|false|true|<[^<>]+>|\$(?:\{[^{}]+\}|\w+)|(?:process|import\.meta)\.env\.\w+)$/i;

function populated(value: string) {
  const token = value.trimStart().replace(/^(?:Bearer|Basic|Token)[ \t]+/i, "").trim();
  return token !== "" && !placeholder.test(token);
}

export function embeddedCredential(text: string, file: string) {
  if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:ah[po]_|gh[pousr]_|github_pat_)[\w-]{20,}/.test(text)) return true;
  for (const [, key] of text.matchAll(/\bsk-([\w-]{20,})/g)) {
    // Short lowercase class names such as sk-skeleton-loading-placeholder occur in ordinary stylesheets.
    if (key.length >= 40 || /[A-Z0-9_]/.test(key) || !key.includes("-")) return true;
  }
  for (const [, token] of text.matchAll(/\bBearer[ \t]+([a-z0-9._~+/-]{12,})/gi)) {
    // A period ending a sentence does not turn “Bearer authentication” into a token.
    if (token.length >= 24 || /[^a-z.]/i.test(token) || /\.[a-z]/i.test(token)) return true;
  }
  const config = environment.test(file) || configuration.test(file);
  if (config) {
    for (const [, value] of text.matchAll(bare)) if (populated(value)) return true;
    for (const [, , , value, end] of text.matchAll(assigned)) {
      if ((end || value.length >= 512) && populated(value)) return true;
    }
  }
  for (const [match, operator, , value, end] of text.matchAll(literal)) {
    if (!end && value.length < 512) continue;
    // A password field's label or validation message in a translation dictionary.
    if (operator === ":" && !config && file !== "capabilities.json" && /\bpassword["']?[ \t]*:/i.test(match)
      && /^(?:password|password is required[.!]?|enter (?:your )?password[.!]?)$/i.test(value.trim())) continue;
    if (populated(value)) return true;
  }
  return false;
}

export function privateCredentialFile(file: string) {
  if (environment.test(file)) return !/\.env\.(?:sample|example|template)$/i.test(file);
  return /(?:^|\/)(?:\.netrc|\.npmrc|credentials\.json|id_(?:rsa|ed25519|ecdsa)|[^/]+\.(?:key|p12|pfx))$/i.test(file);
}
