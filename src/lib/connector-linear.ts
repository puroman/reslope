import { linearIssueFields, type LinearProjectRead } from "@reslope/contracts/capabilities";
import { z } from "zod";
import { connectorDocumentPath, type ConnectorDocument } from "@/lib/connector-types";
import { linearHost } from "@/lib/linear-oauth";
import { safeFetch } from "@/lib/safe-fetch";

const pageSize = 50;
const issueLimit = 1_000;
const projectQuery = `query ArtifactLinearProject($name: String!) {
  projects(first: 2, filter: { name: { eq: $name } }) { nodes { id } pageInfo { hasNextPage } }
}`;
const selection = {
  identifier: "identifier", title: "title", state: "state { name type }",
  assignee: "assignee { name }", priority: "priority",
  "attachments.url": "attachments(first: 10) { nodes { url } }", updatedAt: "updatedAt",
};
const issue = z.object({
  identifier: z.string().regex(/^[A-Za-z0-9_-]+$/).max(200),
  title: z.string().optional(),
  state: z.object({ name: z.string(), type: z.string() }).nullish(),
  assignee: z.object({ name: z.string() }).nullish(),
  priority: z.number().optional(),
  attachments: z.object({ nodes: z.array(z.object({ url: z.string() })).max(10) }).optional(),
  updatedAt: z.string().optional(),
});
const projects = z.object({
  projects: z.object({ nodes: z.array(z.object({ id: z.string().min(1) })).length(1),
    pageInfo: z.object({ hasNextPage: z.literal(false) }) }),
});
const issuePage = z.object({ issues: z.object({
  nodes: z.array(issue).max(pageSize),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().min(1).max(4096).nullish() }),
}) });

export async function readLinearProject(
  request: LinearProjectRead, headers: HeadersInit, fetchedAt: string, assertCurrent: () => Promise<void>,
): Promise<ConnectorDocument[]> {
  async function query<T>(schema: z.ZodType<T>, document: string, variables: Record<string, unknown>): Promise<T> {
    await assertCurrent();
    const response = await safeFetch(`https://${linearHost}/graphql`, {
      allowedHost: linearHost, method: "POST", headers,
      body: JSON.stringify({ query: document, variables }),
    });
    const result = await response.json();
    if (result?.errors?.length) throw new Error("Linear could not complete the project query");
    return schema.parse(result?.data);
  }

  const project = await query(projects, projectQuery, { name: request.project });
  const projectId = project.projects.nodes[0].id;
  const fields = new Set(request.fields ?? linearIssueFields);
  fields.add("identifier");
  const issueQuery = `query ArtifactLinearIssues($projectId: ID!, $first: Int!, $after: String) {
    issues(first: $first, after: $after, filter: { project: { id: { eq: $projectId } } }) {
      nodes { ${[...fields].map(field => selection[field]).join(" ")} }
      pageInfo { hasNextPage endCursor }
    }
  }`;
  let after: string | null = null;
  let truncated = false;
  const cursors = new Set<string>();
  const issues = new Map<string, Record<string, unknown>>();
  for (let page = 0; page < issueLimit / pageSize; page++) {
    const result: z.infer<typeof issuePage> = await query(issuePage, issueQuery, { projectId, first: pageSize, after });
    const connection = result.issues;
    for (const row of connection.nodes) {
      const data = Object.fromEntries([...fields].map(field => field === "attachments.url"
        ? ["attachments", row.attachments?.nodes ?? []] : [field, row[field] ?? null]));
      issues.set(row.identifier, data);
    }
    truncated = connection.pageInfo.hasNextPage;
    if (!truncated) break;
    const cursor: string | null | undefined = connection.pageInfo.endCursor;
    if (!cursor || cursors.has(cursor)) throw new Error("Linear returned an invalid page cursor");
    cursors.add(cursor);
    after = cursor;
  }

  const { into } = request;
  if (typeof into === "string") {
    return [{ path: connectorDocumentPath(into), data: { issues: [...issues.values()], fetchedAt, ...(truncated && { truncated }) } }];
  }
  return [...issues].map(([identifier, data]) => ({
    path: connectorDocumentPath(into.collection + "/" + identifier), data: { ...data, fetchedAt },
  }));
}
