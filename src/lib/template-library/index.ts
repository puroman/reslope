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

/** Review is still required. Only flag recognizable keys, tokens or literal values. */
const secretName = String.raw`\b(?:x[-_]?api[-_]?key|api[-_]?key|(?:access[-_]?|refresh[-_]?)?token|(?:client[-_]?)?secret|private[-_]?key|password|authorization)\b`;
const literal = new RegExp(secretName + /["']?[ \t]*[:=][ \t]*["'`]([^"'`\r\n]{1,512})/.source, "gi");
const setting = new RegExp(/^[ \t]*(?:export[ \t]+)?/.source + secretName + /[ \t]*[:=][ \t]*([^="'`\s,;#}\]]{1,512})/.source, "gim");
const placeholder = /^(?:null|undefined|false|true|<[^<>]+>|\$(?:\{[^{}]+\}|\w+)|(?:process|import\.meta)\.env\.\w+)$/i;

export function embeddedCredential(text: string, file = "") {
  if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:ah[po]_|gh[pousr]_|github_pat_|sk-)[\w-]{20,}/.test(text)) return true;
  for (const [, value] of text.matchAll(/\bBearer[ \t]+([a-z0-9._~+/-]{12,})/gi)) {
    if (value.length >= 24 || /[^a-z]/i.test(value)) return true;
  }
  // Code often assigns a variable or compares a value. Configuration files can also hold bare values.
  const bare = (!file && /^[ \t]*(?:export[ \t]+)?[\w-]+[ \t]*=[^=]/m.test(text)) || /(?:^|\/)\.env(?:\.|$)|\.(?:ya?ml|toml|ini|conf|config|properties|sh)$/i.test(file);
  for (const pattern of bare ? [literal, setting] : [literal]) {
    for (const [, value] of text.matchAll(pattern)) {
      if (value.trim() && !placeholder.test(value.trim())) return true;
    }
  }
  return false;
}

export function privateCredentialFile(file: string) {
  const privateFile = /(?:^|\/)(?:\.env(?:\..+)?|\.netrc|\.npmrc|credentials\.json|id_(?:rsa|ed25519|ecdsa)|[^/]+\.(?:key|p12|pfx))$/i;
  return privateFile.test(file) && !/\.env\.(?:sample|example|template)$/i.test(file);
}
