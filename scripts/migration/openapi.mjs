import { templatePaths, templateSchemas } from "./template-api.mjs";
import assert from "node:assert/strict";
import { findAnswerSchema, findRequestSchema, grepAnswerSchema, grepRecoveryErrorSchema, grepRequestSchema, patchAnswerSchema, patchRecoveryErrorSchema, patchRequestSchema, readAnswerSchema, readRequestSchema, retrievalErrorSchema } from "@reslope/contracts/retrieval";
import { actionsSchema, actionRunRequest } from "@reslope/contracts/artifact-actions";
import { dataRuntimeRequest, personalDataRequest } from "@reslope/contracts/artifact-data-http";
import { connectorsSchema, personalSharingSchema } from "@reslope/contracts/capabilities";
import { answersOldNames, KEPT, NEW_NAMES, takesOldNames } from "@reslope/contracts/api-names";
import { artifactStatusSchema, lifecycleChangeSchema } from "@reslope/contracts/artifact-status";
import { pathFields, siteOperations } from "@reslope/contracts/site-operations";
import { z } from "zod";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../packages/contracts/", import.meta.url));
const document = {
  openapi: "3.1.0",
  info: { title: "Reslope API", version: "0.7.0" },
  paths: { ...templatePaths },
  components: { schemas: { ...templateSchemas }, securitySchemes: {} },
};
for (const name of readdirSync(join(root, "routes")).filter(name => name.endsWith(".json")).sort()) {
  const fragment = JSON.parse(readFileSync(join(root, "routes", name), "utf8"));
  for (const [target, items] of [
    [document.paths, fragment.paths],
    [document.components.schemas, fragment.schemas],
    [document.components.securitySchemes, fragment.securitySchemes],
  ]) {
    for (const [key, value] of Object.entries(items ?? {})) {
      // Two files may describe different methods of one path.
      const shared = target === document.paths && Object.hasOwn(target, key);
      for (const method of shared ? Object.keys(value) : []) {
        assert(!Object.hasOwn(target[key], method), `Duplicate contract entry ${method} ${key} in ${name}`);
      }
      assert(shared || !Object.hasOwn(target, key), `Duplicate contract entry ${key} in ${name}`);
      target[key] = shared ? { ...target[key], ...value } : value;
    }
  }
}
const connectorDeclaration = z.toJSONSchema(connectorsSchema, { reused: "ref" });
delete connectorDeclaration.$schema;
document.components.schemas.ConnectorDeclaration = JSON.parse(JSON.stringify(connectorDeclaration, (key, value) =>
  key === "$ref" && value.startsWith("#/$defs/")
    ? value.replace("#/", "#/components/schemas/ConnectorDeclaration/")
    : value,
));
for (const [name, schema] of Object.entries({ PersonalSharing: personalSharingSchema, ArtifactActions: actionsSchema, ArtifactActionRun: actionRunRequest, ArtifactDataRuntimeRequest: dataRuntimeRequest, PersonalDataRequest: personalDataRequest, ArtifactStatus: artifactStatusSchema, LifecycleChange: lifecycleChangeSchema })) {
  // As input, so that an answer may gain fields. A strict object still refuses them.
  const definition = z.toJSONSchema(schema, { io: "input" });
  delete definition.$schema;
  document.components.schemas[name] = definition;
}
const jsonResponse = (description, schema) => ({
  description, ...(schema && { content: { "application/json": { schema } } }),
});
const find = document.paths["/api/v1/search"].get;
find.parameters.push(...["passages", "max_chars", "cursor"].map(name => ({
  name, in: "query", schema: findRequestSchema.properties[name],
})));
const findResponse = find.responses[200].content["application/json"].schema;
const findRow = findResponse.properties.results.items;
findRow.properties = {
  ...findRow.properties, ...findAnswerSchema.properties.results.items.properties,
  snippet: { type: "string", description: "The first returned passage." },
};
for (const field of ["notice", "next", "omitted"]) {
  findResponse.properties[field] = findAnswerSchema.properties[field];
}
document.components.schemas.GrepRecoveryError = grepRecoveryErrorSchema;
const grepRecovery = { $ref: "#/components/schemas/GrepRecoveryError" };
document.paths["/api/v1/artifacts/{slug}/grep"] = {
  get: {
    operationId: "grepArtifact",
    "x-agent": { mcp: "reslope_grep", cli: "grep" },
    summary: "Search an artifact for literal text",
    description: "Search extracted text or original UTF-8 files with source-export permission. To continue, send next as cursor and versionId as version_id.",
    parameters: Object.entries(grepRequestSchema.properties).map(([name, schema]) => ({
      name,
      in: name === "slug" ? "path" : "query",
      required: name === "slug" || grepRequestSchema.required.includes(name),
      schema: name === "case" ? { type: "integer", enum: [0, 1], default: 1 } : schema,
    })),
    responses: {
      200: jsonResponse("A page of literal matches.", grepAnswerSchema),
      400: jsonResponse("Invalid request. A short pattern returns pattern_too_short with a recovery call.", {
        oneOf: [grepRecovery, { type: "object", properties: { error: { type: "string" } }, required: ["error"] }],
      }),
      403: jsonResponse("Original files require source-export permission.", grepRecovery),
      404: jsonResponse("The artifact or version is unavailable."),
      410: jsonResponse("The artifact has been taken down."),
      429: jsonResponse("The rate limit was reached."),
    },
  },
};
const { slug, path: editPath, expected_version, edits } = patchRequestSchema.properties;
const capabilities = { type: "object" };
const content = { type: "string" };
const method = { enum: ["source", "visual", "api"] };
const validationError = { type: "object", properties: { error: { type: "string" } }, required: ["error"] };
document.paths["/api/v1/artifacts/{slug}/edit"] = {
  post: {
    operationId: "editArtifactFile",
    "x-agent": { mcp: "reslope_edit", cli: "edit" },
    summary: "Patch or replace one artifact file",
    description: "Patch requests require expected_version and a relative path. Ordered edits each match old_str exactly once and commit together. Complete replacements use content. Omit both for a capabilities-only edit.",
    parameters: [
      { name: "slug", in: "path", required: true, schema: slug },
      { name: "expected_version", in: "query", schema: expected_version },
    ],
    requestBody: {
      required: true,
      content: { "application/json": { schema: { oneOf: [
        { type: "object", properties: { path: editPath, edits, capabilities, method }, required: ["path", "edits"], additionalProperties: false },
        { type: "object", properties: { path: content, content, capabilities, method, baseVersionId: expected_version }, required: ["content"], additionalProperties: false },
        { type: "object", properties: { capabilities, method }, required: ["capabilities"], additionalProperties: false },
      ] } } },
    },
    responses: {
      200: jsonResponse("New version. Patch edits include a locator per replacement.", {
        oneOf: [patchAnswerSchema, { type: "object", properties: { versionId: expected_version }, required: ["versionId"], not: { required: ["edits"] } }],
      }),
      400: jsonResponse("Invalid request or a patch match error with recovery guidance.", { oneOf: [patchRecoveryErrorSchema, validationError] }),
      403: jsonResponse("The caller lacks permission to edit the artifact."),
      404: jsonResponse("The artifact is unavailable."),
      409: jsonResponse("The expected version differs from the current version."),
      413: jsonResponse("The request or patch file exceeds its size limit."),
    },
  },
};
document.components.schemas.RetrievalError = retrievalErrorSchema;
const retrievalError = { $ref: "#/components/schemas/RetrievalError" };
const readResponseSchema = {
  ...readAnswerSchema,
  properties: {
    ...readAnswerSchema.properties,
    slug: { type: "string" },
    title: { type: "string" },
    kind: { type: "string" },
    file: { type: ["string", "null"] },
    chars: { type: "integer", minimum: 0 },
    status: { $ref: "#/components/schemas/ArtifactStatus" },
  },
  additionalProperties: true,
};
document.paths["/api/v1/artifacts/{slug}/text"] = {
  get: {
    operationId: "readArtifactText",
    "x-agent": { mcp: "reslope_read", cli: "read" },
    summary: "Read artifact text and status",
    description: "Supply status.recommended.versionId as version_id to read the designated reference. An unqualified read selects latest or the share\u2019s fixed version. Page with at=<locator> or offset (characters for extracted text, bytes with at/offset on one file); without at or offset a file reads exactly as before, with max_chars counted in characters. To continue, send next as at.",
    parameters: Object.entries(readRequestSchema.properties).map(([name, schema]) => ({
      name,
      in: name === "slug" ? "path" : "query",
      required: name === "slug" || readRequestSchema.required.includes(name),
      schema,
    })),
    responses: {
      200: jsonResponse("Text and status for the admitted version.", readResponseSchema),
      400: jsonResponse("Invalid request. An out-of-range offset returns offset_out_of_range with its total and a recovery call.", {
        oneOf: [retrievalError, { type: "object", properties: { error: { type: "string" } }, required: ["error"] }],
      }),
      403: jsonResponse("Original files require source-export permission; the error carries the text-scope recovery call.", retrievalError),
      404: jsonResponse("The artifact or version is unavailable."),
      410: jsonResponse("The artifact has been taken down."),
      429: jsonResponse("The rate limit was reached."),
    },
  },
};
document.components.securitySchemes.SitesBearer = {
  type: "http", scheme: "bearer", description: "A restricted agent token, the management credential of an account, a personal token or the operator token. Each operation says which of them it takes.",
};
for (const { name, summary, method, path, cli, input, person, scopes } of siteOperations) {
  const { properties = {}, required = [] } = z.toJSONSchema(input, { io: "input" }), inPath = pathFields({ path });
  const rest = Object.entries(properties).filter(([field]) => !inPath.includes(field)), needed = required.filter(field => !inPath.includes(field));
  const error = { type: "object", properties: { error: { type: "string" }, code: { type: "string" }, details: { type: "object" } }, required: ["error", "code"] };
  const id = "sites" + name.replace(/(?:^|_)(\w)/g, (_, letter) => letter.toUpperCase());
  document.paths[path] = { ...document.paths[path], [method.toLowerCase()]: {
    operationId: id, "x-agent": { mcp: method === "GET" ? "reslope_sites_read" : "reslope_sites_write", cli }, summary,
    ...(scopes.length && { description: `An agent token needs ${scopes.join(" or ")}.` }),
    parameters: [
      ...inPath.map(field => ({ name: field, in: "path", required: true, schema: properties[field] })),
      ...(method === "GET" ? rest.map(([field, schema]) => ({ name: field, in: "query", required: needed.includes(field), schema })) : []),
    ],
    ...((method === "DELETE" ? rest.length : method !== "GET") && { requestBody: { required: needed.length > 0, content: { "application/json": { schema: { type: "object", properties: Object.fromEntries(rest), ...(needed.length && { required: needed }), additionalProperties: false } } } } }),
    responses: {
      200: jsonResponse("The result of the operation.", { type: "object", additionalProperties: true }),
      400: jsonResponse("A field is missing or wrong.", error), 401: jsonResponse("The token is missing, unknown, revoked or expired.", error),
      403: jsonResponse("The token does not allow this.", error), 404: jsonResponse("There is no such thing, or Sites is off.", error),
      409: jsonResponse("The state changed, or a condition is not met.", error), 429: jsonResponse("The token reached a limit.", error),
    },
    security: person === "open" ? [] : [{ SitesBearer: [] }],
  } };
}
// Any limit says how long to wait. The one for images that wait for their comment is a number of images, and has no time.
const wait = { description: "Seconds to wait before the next try. Missing if waiting alone does not help.", schema: { type: "integer", minimum: 1 } };
for (const path of Object.values(document.paths)) for (const { responses } of Object.values(path)) {
  if (responses?.[429]) responses[429] = { ...responses[429], headers: { "Retry-After": wait, ...responses[429].headers } };
}
// Answers have the old and the new names, and requests take either.
const schemaOf = schema => schema.$ref ? document.components.schemas[schema.$ref.split("/").pop()] : schema;
const renamed = new Set();
function describeNames(schema, asked) {
  if (!schema || typeof schema !== "object" || renamed.has(schema)) return;
  if (schema.$ref) return schema.$ref.startsWith("#/components/schemas/") ? describeNames(schemaOf(schema), asked) : undefined;
  renamed.add(schema);
  for (const [name, field] of Object.entries(schema.properties ?? {})) {
    if (!asked && !KEPT.includes(name)) describeNames(field, asked);
    const next = Object.hasOwn(NEW_NAMES, name) && NEW_NAMES[name];
    if (!next || schema.properties[next]) continue;
    schema.properties[next] = field;
    schema.properties[name] = { ...field, deprecated: true };
    if (!schema.required?.includes(name)) continue;
    if (!asked) schema.required.push(next);
    else {
      const needed = schema.required.filter(each => each !== name);
      if (needed.length) schema.required = needed;
      else delete schema.required;
      schema.anyOf = [{ required: [next] }, { required: [name] }];
    }
  }
  if (asked) return;
  for (const part of [schema.items, schema.additionalProperties, ...schema.oneOf ?? [], ...schema.anyOf ?? [], ...schema.allOf ?? []]) describeNames(part, asked);
}
for (const [path, operations] of Object.entries(document.paths)) for (const operation of Object.values(operations)) {
  const example = path.replace(/\{[^}]+\}/g, "x"), json = place => place?.content?.["application/json"]?.schema;
  if (takesOldNames(example)) {
    if (json(operation.requestBody)) describeNames(json(operation.requestBody), true);
    for (const old of operation.parameters?.filter(each => each.in === "query" && NEW_NAMES[each.name]) ?? []) {
      operation.parameters.push({ ...old, name: NEW_NAMES[old.name] });
      old.deprecated = true;
    }
  }
  if (answersOldNames(example)) for (const [status, answer] of Object.entries(operation.responses ?? {})) if (/^2/.test(status)) describeNames(json(answer), false);
}
const output = JSON.stringify(document, null, 2) + "\n";
// Tests import the description and must not write the file that others read at the same time.
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(join(root, "openapi.json"), output);
export default document;
