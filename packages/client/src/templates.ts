import type { TemplateCopy, TemplateDetail, TemplateList, TemplateSave, TemplateScope, TemplateSummary, TemplateUse } from "@reslope/contracts/templates";
import type { FeedRequestOptions } from "./index";

export type TemplateQuery = { q?: string; scope?: TemplateScope; kind?: TemplateSummary["kind"]; capability?: string; limit?: number; offset?: number };
export type TemplateOptions = FeedRequestOptions & { workspaceId?: string };
export type TemplateSource = TemplateDetail & Omit<TemplateList, "templates" | "total">;
export type TemplateChanges = Partial<Pick<TemplateSave, "title" | "description" | "instructions" | "aliases">>;

const root = "api/v1/templates";
const segment = (id: string) => {
  if (typeof id !== "string" || !/^[\w-]{1,200}$/.test(id)) throw new Error("Invalid template identifier");
  return id;
};
const texts = (values: unknown) => Array.isArray(values) && values.every(value => typeof value === "string");
function summary(item: TemplateSummary, source = false) {
  if (!source) segment(item?.id);
  if (!item || typeof item.title !== "string" || typeof item.description !== "string" ||
      typeof item.versionId !== "string" || !item.versionId || !["single", "folder", "document"].includes(item.kind) ||
      !["builtin", "personal", "workspace"].includes(item.scope) || typeof item.canManage !== "boolean" ||
      !texts(item.aliases) || !texts(item.capabilities) || !texts(item.matches)) throw new Error("Invalid template");
}
function workspace(data: Pick<TemplateList, "workspaceId" | "workspaceName" | "canPublishWorkspace">, expected?: string) {
  if (!data || typeof data.workspaceId !== "string" || !data.workspaceId || (expected && data.workspaceId !== expected) ||
      typeof data.workspaceName !== "string" || typeof data.canPublishWorkspace !== "boolean") throw new Error("Invalid template workspace");
}
function detail<T extends TemplateDetail>(item: T, source = false) {
  summary(item, source);
  if (!texts(item.files) || item.fileCount !== item.files.length || !Number.isSafeInteger(item.byteSize) || item.byteSize < 0 ||
      typeof item.entry !== "string" || typeof item.instructions !== "string") throw new Error("Invalid template details");
  if (item.scope !== "builtin" || source || !item.id.startsWith("builtin-") || typeof item.previewHtml !== "string") delete item.previewHtml;
  return item;
}

export function templateClient(
  read: (path: string, description: string, init: RequestInit, params?: URLSearchParams) => Promise<unknown>,
  protect: (options: FeedRequestOptions) => RequestInit,
) {
  function send<T>(path: string, options: TemplateOptions = {}, method = "GET", body?: unknown, params?: URLSearchParams) {
    const init = protect(options), headers = new Headers(init.headers);
    if (options.workspaceId) headers.set("x-artifact-tenant", options.workspaceId);
    if (body) headers.set("content-type", "application/json");
    return read(root + path, "Template request failed", { ...init, headers, method, body: JSON.stringify(body) }, params) as Promise<T>;
  }
  return {
    async setBuiltinTemplates(enabled: boolean, options: FeedRequestOptions = {}) {
      const init = protect(options), headers = new Headers(init.headers);
      headers.set("content-type", "application/json");
      const body = JSON.stringify({ values: { builtinTemplates: enabled ? "on" : "off" } });
      await read("api/v1/admin/settings", "Unable to change built-in templates", { ...init, headers, method: "PUT", body });
    },
    async list(query: TemplateQuery = {}, options?: TemplateOptions) {
      const params = new URLSearchParams();
      for (const key of ["q", "scope", "kind", "capability", "limit", "offset"] as const) {
        if (query[key] !== undefined) params.set(key, String(query[key]));
      }
      const list = await send<TemplateList>("", options, "GET", undefined, params);
      workspace(list, options?.workspaceId);
      if (!Array.isArray(list.templates) || !Number.isSafeInteger(list.total) || list.total < 0) throw new Error("Invalid template list");
      if (list.workspaces !== undefined && (!Array.isArray(list.workspaces) ||
          !list.workspaces.every(each => typeof each?.workspaceId === "string" && each.workspaceId && typeof each.workspaceName === "string"))) {
        throw new Error("Invalid template workspaces");
      }
      for (const item of list.templates) summary(item);
      return list;
    },
    async get(id: string, options?: TemplateOptions) {
      const item = detail(await send<TemplateDetail>("/" + segment(id), options));
      if (item.id !== id) throw new Error("Unexpected template");
      if (item.workspaceId !== undefined && (typeof item.workspaceId !== "string" || !item.workspaceId)) throw new Error("Invalid template workspace");
      return item;
    },
    async source(slug: string, options?: TemplateOptions) {
      const item = detail(await send<TemplateSource>("/source/" + segment(slug), options), true);
      workspace(item, options?.workspaceId);
      if (item.sourceSlug !== slug) throw new Error("Unexpected template source");
      return item;
    },
    async save(body: TemplateSave, options?: TemplateOptions) {
      segment(body.slug);
      return detail(await send<TemplateDetail>("", options, "POST", body));
    },
    async use(id: string, body: TemplateUse, options?: TemplateOptions) {
      const copy = await send<TemplateCopy>("/" + segment(id) + "/use", options, "POST", body);
      if (copy?.templateId !== id || typeof copy.title !== "string" || typeof copy.versionId !== "string" ||
          typeof copy.slug !== "string" || !/^[\w-]{1,100}$/.test(copy.slug)) throw new Error("Invalid template copy");
      return copy;
    },
    async update(id: string, changes: TemplateChanges, options?: TemplateOptions) {
      const item = detail(await send<TemplateDetail>("/" + segment(id), options, "PATCH", changes));
      if (item.id !== id) throw new Error("Unexpected template");
      return item;
    },
    async remove(id: string, options?: TemplateOptions) {
      const result = await send<{ ok: true; grantRetained?: boolean }>("/" + segment(id), options, "DELETE");
      if (result?.ok !== true || result.grantRetained !== undefined && typeof result.grantRetained !== "boolean") throw new Error("Template removal not confirmed");
      return result;
    },
  };
}
