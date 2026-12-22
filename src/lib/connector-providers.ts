import { isLinearProjectConnector, type CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { assertCatalogAnswer, catalogHeaders, catalogRead, fixedReadUrl } from "@/lib/connector-catalog";
import { googleDocument, googleDocsHost } from "@/lib/connector-google-docs";
import { connectorDocumentPath, posthog, type ConnectorDocument } from "@/lib/connector-types";

export type ConnectorDeclaration = NonNullable<CapabilityDeclaration["connectors"]>[string];
export type ModelConnector = Extract<ConnectorDeclaration, { type: "anthropic" | "openai" }>;
type Target = ConnectorDeclaration["requests"][string]["into"];
type ConnectorRead = {
  url: string;
  method: "GET" | "POST";
  body?: string;
  reservedTokens?: number;
  documents(answer: unknown, fetchedAt: string): ConnectorDocument[];
};

export function isModelConnector(declaration: ConnectorDeclaration): declaration is ModelConnector {
  return declaration.type === "anthropic" || declaration.type === "openai";
}

export function connectorHeaders(declaration: ConnectorDeclaration, key: string): HeadersInit {
  switch (declaration.type) {
    case "http": {
      const { header, prefix } = declaration.auth ?? { header: "Authorization", prefix: "Bearer " };
      if (/^(?:host|connection|upgrade|te|trailer|transfer-encoding|content-length|cookie|set-cookie|expect|origin|referer|forwarded|x-http-method(?:-override)?|(?:proxy|sec|x-forwarded)-.*)$/i.test(header)) {
        throw new Error("Invalid credential header");
      }
      return { [header]: (prefix ?? "") + key };
    }
    case "anthropic":
      return { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" };
    case "posthog":
    case "openai":
      return posthog.headers(key);
    case "linear":
      return isLinearProjectConnector(declaration) ? { authorization: "Bearer " + key, "content-type": "application/json" } : catalogHeaders("linear", key);
    case "google_docs":
      return { authorization: "Bearer " + key, accept: "application/json" };
    default:
      return catalogHeaders(declaration.type, key);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function keyedRows(answer: unknown, key: string): Record<string, unknown>[] {
  const candidates: Record<string, unknown>[][] = [];
  let foundEmpty = false;
  function find(value: unknown, depth: number) {
    if (Array.isArray(value)) {
      if (!value.length) foundEmpty = true;
      else if (value.every(row => isRecord(row) && Object.hasOwn(row, key))) candidates.push(value);
    } else if (depth && isRecord(value)) {
      for (const child of Object.values(value)) find(child, depth - 1);
    }
  }
  find(answer, 5);
  if (candidates.length === 1) return candidates[0];
  if (!candidates.length && foundEmpty) return [];
  throw new Error("A collection needs one identifiable array of keyed rows");
}

function mappedDocuments(target: Target, answer: unknown, fetchedAt: string, keep?: readonly string[]): ConnectorDocument[] {
  const select = (row: Record<string, unknown>) => keep
    ? Object.fromEntries(keep.filter(name => Object.hasOwn(row, name)).map(name => [name, row[name]]))
    : row;
  if (typeof target === "string") {
    const row = isRecord(answer) ? answer : Array.isArray(answer) ? { rows: answer } : null;
    if (!row) throw new Error("Connector response must be a JSON object or array");
    return [{ path: connectorDocumentPath(target), data: { ...select(row), fetchedAt } }];
  }
  return keyedRows(answer, target.key).map(row => {
    const key = row[target.key];
    if ((typeof key !== "string" && typeof key !== "number") || String(key).includes("/")) {
      throw new Error("Invalid connector row key");
    }
    return { path: connectorDocumentPath(target.collection + "/" + String(key)), data: { ...select(row), fetchedAt } };
  });
}

function modelReads(declaration: ModelConnector, host: string, inputs: ReadonlyMap<string, unknown>): ConnectorRead[] {
  const anthropic = declaration.type === "anthropic";
  return Object.values(declaration.requests).map(({ model, prompt, inputs: paths, max_tokens, into }) => {
    const content = paths?.length
      ? prompt + "\n\n" + JSON.stringify(Object.fromEntries(paths.map(path => [path, inputs.get(path)])))
      : prompt;
    const messages = [{ role: "user", content }];
    return {
      method: "POST",
      url: `https://${host}/v1/${anthropic ? "messages" : "chat/completions"}`,
      body: JSON.stringify({ model, messages, ...(anthropic ? { max_tokens } : { max_completion_tokens: max_tokens, store: false }) }),
      reservedTokens: Buffer.byteLength(content) + 256 + max_tokens,
      documents: (answer: unknown, fetchedAt: string) => {
        const response = answer as { content?: { type?: string; text?: unknown }[]; choices?: { message?: { content?: unknown } }[] };
        const text = anthropic
          ? Array.isArray(response?.content) && response.content.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text).join("\n")
          : response?.choices?.[0]?.message?.content;
        if (typeof text !== "string" || !text.length) throw new Error("The model returned no text");
        return [{ path: connectorDocumentPath(into), data: { text, fetchedAt } }];
      },
    };
  });
}

export function connectorReads(declaration: ConnectorDeclaration, host: string, inputs: ReadonlyMap<string, unknown>): ConnectorRead[] {
  if (isModelConnector(declaration)) return modelReads(declaration, host, inputs);
  if (declaration.type === "http") {
    return Object.values(declaration.requests).map(({ get, query, into, keep }) => ({
      method: "GET",
      url: fixedReadUrl(host, get, query),
      documents: (answer, fetchedAt) => mappedDocuments(into, answer, fetchedAt, keep),
    }));
  }
  if (declaration.type === "posthog") {
    return posthog.reads(declaration, host).map(({ target, ...read }) => ({
      ...read,
      documents: (answer, fetchedAt) => posthog.documents(target, answer, fetchedAt),
    }));
  }
  if (declaration.type === "google_docs") {
    return Object.values(declaration.requests).map(({ documentId, into }) => ({
      method: "GET",
      url: fixedReadUrl(googleDocsHost, "/v1/documents/" + encodeURIComponent(documentId), {
        includeTabsContent: true,
        suggestionsViewMode: "PREVIEW_WITHOUT_SUGGESTIONS",
      }),
      documents: (answer, fetchedAt) => [{
        path: connectorDocumentPath(into), data: { ...googleDocument(answer, documentId), fetchedAt },
      }],
    }));
  }
  if (isLinearProjectConnector(declaration)) return [];
  return Object.values(declaration.requests).map(request => ({
    ...catalogRead(declaration.type, host, request),
    documents: (answer, fetchedAt) => {
      assertCatalogAnswer(declaration.type, answer);
      return mappedDocuments(request.into, answer, fetchedAt);
    },
  }));
}

export function connectorOutputGuard(key: string, headers: HeadersInit = {}) {
  const variants = new Set<string>();
  const trimmed = key.trim();
  const sentCredentials = [...new Headers(headers).values()].filter(value => value.includes(trimmed));
  for (const value of new Set([key, trimmed, ...sentCredentials])) {
    const bytes = Buffer.from(value);
    const percent = [...bytes].map(byte => "%" + byte.toString(16).padStart(2, "0")).join("");
    for (const form of [
      value, encodeURIComponent(value), new URLSearchParams({ k: value }).toString().slice(2),
      percent, percent.toUpperCase(), bytes.toString("hex"), bytes.toString("hex").toUpperCase(),
      bytes.toString("base64").replace(/=+$/, ""), bytes.toString("base64url"),
    ]) variants.add(JSON.stringify(form).slice(1, -1));
  }
  return (document: ConnectorDocument) => {
    const json = JSON.stringify(document);
    for (const variant of variants) {
      if (json.includes(variant)) throw new Error("Connector output contains its credential");
    }
  };
}
