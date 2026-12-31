export type TemplateScope = "builtin" | "personal" | "workspace";
export type TemplateSummary = {
  id: string;
  title: string;
  description: string;
  scope: TemplateScope;
  kind: "single" | "folder" | "document";
  aliases: string[];
  capabilities: string[];
  matches: string[];
  canManage: boolean;
  versionId: string;
};
export type TemplateList = {
  builtinTemplates?: boolean;
  templates: TemplateSummary[];
  workspaces?: { workspaceId: string; workspaceName: string }[];
  total: number;
  workspaceId: string;
  workspaceName: string;
  canPublishWorkspace: boolean;
};
export type TemplateDetail = TemplateSummary & {
  instructions: string;
  files: string[];
  fileCount: number;
  byteSize: number;
  entry: string;
  previewHtml?: string;
  sourceSlug?: string;
};
export type TemplateSave = {
  slug: string;
  versionId: string;
  title: string;
  description?: string;
  aliases?: string[];
  instructions?: string;
  scope?: "personal" | "workspace";
  confirmFiles: true;
  requestId: string;
};
export type TemplateUse = { title?: string; requestId: string };
export type TemplateCopy = { slug: string; title: string; versionId: string; url: string; templateId: string };
