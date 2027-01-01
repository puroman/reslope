import { instanceBrand } from "@reslope/contracts/brand-card";
import browserColors from "@reslope/contracts/browser-colors.json" with { type: "json" };
import { mountPath } from "@reslope/contracts/mount-path";

export const platformCopy = {
  description: "Manage your agent’s pages, reports and documents. Share a link, discuss with your collaborators, and let an agent keep improving the work.",
} as const;

export function platformRobots(indexingEnabled: boolean, base: string) {
  if (!indexingEnabled) return { rules: { userAgent: "*", allow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/for-agents"],
      disallow: ["/me", "/account", "/admin", "/notifications", "/tenants", "/activate", "/api/", "/oauth/"],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}

export function platformSitemap(indexingEnabled: boolean, base: string) {
  return indexingEnabled ? [
    { url: `${base}/`, changeFrequency: "monthly" as const, priority: 1 },
    { url: `${base}/?scope=public`, changeFrequency: "daily" as const, priority: 0.8 },
    { url: `${base}/for-agents`, changeFrequency: "monthly" as const, priority: 0.7 },
  ] : [];
}

export function platformManifest(basePath: string, name?: string) {
  const brand = instanceBrand(name);
  return {
    name: brand.displayName,
    short_name: brand.shortName,
    description: platformCopy.description,
    start_url: mountPath(basePath, "/"),
    display: "standalone" as const,
    background_color: browserColors.previewLight,
    theme_color: browserColors.previewLight,
    icons: [
      { src: mountPath(basePath, "/icon.png"), sizes: "256x256", type: "image/png" },
      { src: mountPath(basePath, "/apple-icon.png"), sizes: "180x180", type: "image/png" },
    ],
  };
}
