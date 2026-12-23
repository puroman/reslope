import { parseDocumentPath } from "@reslope/contracts/artifact-data";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { safeRelativePath } from "@/lib/storage/rules/paths";

type Declaration = NonNullable<CapabilityDeclaration["connectors"]>[string];
type PostHogDeclaration = Extract<Declaration, { type: "posthog" }>;
type Target = PostHogDeclaration["requests"][string]["into"];

type ConnectorRead = {
  url: string;
  method: "GET" | "POST";
  body?: string;
  target: Target;
};

export type ConnectorDocument = { path: string; data: Record<string, unknown> };

interface ConnectorType<T extends Declaration> {
  host(declaration: T): string;
  headers(key: string): HeadersInit;
  reads(declaration: T, host: string): ConnectorRead[];
  documents(target: Target, answer: unknown, fetchedAt: string): ConnectorDocument[];
}

function posthogSegment(value: string): string {
  if (!/^[A-Za-z0-9_@~-][A-Za-z0-9_.@~-]*$/.test(value)) throw new Error("Invalid PostHog identifier");
  return encodeURIComponent(value);
}

export function connectorDocumentPath(path: string): string {
  if (safeRelativePath(path, "package") !== path) throw new Error("Invalid connector document path");
  return parseDocumentPath(path).path;
}

function posthogDocuments(target: Target, answer: unknown, fetchedAt: string): ConnectorDocument[] {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) throw new Error("Invalid PostHog response");
  if (typeof target === "string") return [{ path: connectorDocumentPath(target), data: { ...answer, fetchedAt } }];

  const { columns, results } = answer as { columns?: unknown; results?: unknown };
  if (!Array.isArray(columns) || !columns.every(column => typeof column === "string") ||
      new Set(columns).size !== columns.length || !Array.isArray(results)) {
    throw new Error("Invalid PostHog table");
  }
  const keyColumn = columns.indexOf(target.key);
  if (keyColumn === -1) throw new Error("Missing PostHog key column");
  return results.map((row: unknown) => {
    if (!Array.isArray(row) || row.length !== columns.length) throw new Error("Invalid PostHog row");
    const key = row[keyColumn];
    if ((typeof key !== "string" && typeof key !== "number") || String(key).includes("/")) {
      throw new Error("Invalid PostHog row key");
    }
    return {
      path: connectorDocumentPath(target.collection + "/" + String(key)),
      data: { ...Object.fromEntries(columns.map((column, index) => [column, row[index]])), fetchedAt },
    };
  });
}

export const posthog: ConnectorType<PostHogDeclaration> = {
  host: declaration => declaration.host,
  headers: key => ({ authorization: "Bearer " + key, "content-type": "application/json" }),
  reads: (declaration, host) => {
    const project = posthogSegment(declaration.project);
    return Object.values(declaration.requests).map(({ endpoint, variables, into }) => ({
      method: "POST",
      url: `https://${host}/api/environments/${project}/endpoints/${posthogSegment(endpoint)}/run`,
      body: JSON.stringify({ variables: variables ?? {}, refresh: "force" }),
      target: into,
    }));
  },
  documents: posthogDocuments,
};
