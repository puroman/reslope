import type { Permission } from "@/lib/rbac";

export const TEMPLATE_TAG = "type:template";
export const TEMPLATE_PERMISSION: Permission = "site.admins.manage";

export function changesTemplateMark(before: readonly string[], next: readonly string[]): boolean {
  return before.includes(TEMPLATE_TAG) !== next.includes(TEMPLATE_TAG);
}
