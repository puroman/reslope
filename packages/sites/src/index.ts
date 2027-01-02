import type { SitePluginV1 } from "@reslope/contracts/hosted-sites";
export * from "./files";
export * from "./fields";
export { digest, relocateStyles } from "./html";
export * from "./paths";
export { checkTemplates, view, type Source } from "./pages";
export * from "./policy";
export * from "./resolve";
export * from "./rules";
export * from "./serve";
export { starter } from "./starter";
export { jsonSchema, type Collection, type Field } from "./schema";

export const sites: SitePluginV1 = {
  apiVersion: 1,
  capabilities: ["render"],
  async render(page) {
    return { body: page.body, contentType: page.contentType };
  },
};
