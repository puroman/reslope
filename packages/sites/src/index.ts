import type { SitePluginV1 } from "@reslope/contracts/hosted-sites";

export const sites: SitePluginV1 = {
  apiVersion: 1,
  capabilities: ["render"],
  async render(page) {
    return { body: page.body, contentType: page.contentType };
  },
};
