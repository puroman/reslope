import { z } from "zod";
import { saveInput, searchInput, updateInput, useInput } from "../../src/lib/template-library/index.ts";

/** Input limits come from the same validation as HTTP and MCP. */
function schema(input) {
  const { $schema: _, ...fields } = z.toJSONSchema(input, { io: "input" });
  return fields;
}
const string = { type: "string" }, strings = { type: "array", items: string };
const count = { type: "integer", minimum: 0 }, bool = { type: "boolean" };
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required });
const reference = name => ({ $ref: "#/components/schemas/" + name });
const workspace = { workspaceId: string, workspaceName: string, canPublishWorkspace: bool };
const summary = {
  id: string, title: string, description: string, aliases: strings, matches: strings, capabilities: strings,
  scope: { enum: ["builtin", "personal", "workspace"] }, kind: { enum: ["single", "folder", "document"] },
  versionId: string, canManage: bool,
};
/** Only a saved template has them. */
const portrait = {
  sourceSlug: { ...string, description: "The artifact with the saved version." },
  authorName: { ...string, description: "Who published the saved version. Missing if they have no name or it is no longer known." },
  versionCreatedAt: { type: "integer", description: "When the saved version was published, in milliseconds since 1970." },
  thumbnailVersion: { ...string, description: "The picture of this version, at /api/thumbnails/<sourceSlug>?v=<thumbnailVersion>. Missing while there is none." },
};
const detail = { ...summary, instructions: string, entry: string, files: strings, fileCount: count, byteSize: count };
export const templateSchemas = {
  TemplateSummary: object({ ...summary, ...portrait }, Object.keys(summary)),
  TemplateDetail: object({ ...detail, ...portrait, previewHtml: string, workspaceId: { ...string, description: "The workspace of this answer. Name it in x-artifact-tenant to use or change the template." }, workspaceName: string }, Object.keys(detail)),
  TemplateSource: object({ ...detail, ...workspace, sourceSlug: string }),
  TemplateList: object({ ...workspace, total: count, workspaces: { type: "array", items: object({ workspaceId: string, workspaceName: string }) }, templates: { type: "array", items: reference("TemplateSummary") } }),
  TemplateCopy: object({ slug: string, title: string, versionId: string, url: string, templateId: string }),
};

const path = name => [{ name, in: "path", required: true, schema: string }];
const id = path("id");
const query = Object.entries(schema(searchInput).properties).map(([name, schema]) => ({ name, in: "query", schema }));
const json = schema => ({ content: { "application/json": { schema } } });
const templateCommands = {
  listTemplates: "search", saveTemplate: "save", reviewTemplateSource: "source",
  inspectTemplate: "show", updateTemplate: "update", deleteTemplate: "delete", useTemplate: "use",
};

function operation(operationId, summary, parameters, answer, input) {
  return {
    "x-agent": {
      mcp: "reslope_template_" + (operationId === "inspectTemplate" ? "get" : templateCommands[operationId]),
      cli: "templates " + templateCommands[operationId],
    },
    operationId, summary, parameters: [...parameters, { name: "x-artifact-tenant", in: "header", schema: string }],
    security: [{ UserBearer: [] }, { SessionCookie: [] }, { DevelopmentSessionCookie: [] }, { AutomaticSessionCookie: [] }, { DevelopmentAutomaticSessionCookie: [] }],
    ...(input && { requestBody: { required: true, ...json(schema(input)) } }),
    responses: {
      200: { description: summary, ...json(answer) },
      400: { description: "Invalid template fields or missing file review confirmation." },
      401: { description: "Sign in with an active account." },
      403: { description: "Workspace membership, permission or scope required." },
      404: { description: "Template or source unavailable." },
      409: { description: "Source changed or request ID already used for another operation." },
      429: { description: "Rate limit reached." },
    },
  };
}
export const templatePaths = {
  "/api/v1/templates": {
    get: operation("listTemplates", "Rank visible templates for a task", query, reference("TemplateList")),
    post: operation("saveTemplate", "Save a reviewed version as a personal or workspace template", [], reference("TemplateDetail"), saveInput),
  },
  "/api/v1/templates/source/{slug}": {
    get: operation("reviewTemplateSource", "Review an owned artifact before saving", path("slug"), reference("TemplateSource")),
  },
  "/api/v1/templates/{id}": {
    get: operation("inspectTemplate", "Inspect a template and its files", id, reference("TemplateDetail")),
    patch: operation("updateTemplate", "Change template metadata", id, reference("TemplateDetail"), updateInput),
    delete: operation("deleteTemplate", "Remove a template", [...id, { name: "scope", in: "query", schema: { enum: ["personal", "workspace"] } }],
      object({ ok: { const: true }, grantRetained: bool }, ["ok"])),
  },
  "/api/v1/templates/{id}/use": {
    post: operation("useTemplate", "Create a private copy", id, reference("TemplateCopy"), useInput),
  },
};
