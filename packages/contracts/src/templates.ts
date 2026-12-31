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
  /** The artifact that holds the saved version. A built-in template has none, and no picture, author or date either. */
  sourceSlug?: string;
  /** Who published the saved version. Missing if they have no name or it is no longer known. */
  authorName?: string;
  /** When the saved version was published. */
  versionCreatedAt?: number;
  /** A picture of exactly this version, at /api/thumbnails/<sourceSlug>?v=<thumbnailVersion>. Missing while there is none. */
  thumbnailVersion?: string;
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
  /** The workspace that this answer is for. Later requests name it in the header x-artifact-tenant. */
  workspaceId?: string;
  workspaceName?: string;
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
