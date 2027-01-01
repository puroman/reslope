import { launchUrl, parseLaunchUrl, type LaunchTarget } from "@reslope/contracts/launch";
import { iconPath, iconQuery, shortcutIcon, type ShortcutIcon } from "./shortcut-icons";

export function launchAddress(url: URL, basePath: string) {
  const target = parseLaunchUrl(url.href);
  if (!target || target.server !== url.origin + basePath) return;
  const icon = shortcutIcon(url.searchParams.get("icon"));
  return { target, icon };
}

export function launchManifest(target: LaunchTarget, icon: ShortcutIcon, basePath: string, name = "Reslope") {
  const id = new URL(launchUrl(target)).pathname;
  return {
    id, start_url: id + iconQuery(icon), scope: id, name, short_name: name, display: "standalone",
    icons: ([192, 512] as const).map(size => ({ src: basePath + iconPath(icon, size), type: "image/png", sizes: size + "x" + size })),
  };
}
