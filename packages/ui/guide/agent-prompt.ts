import type { Translator } from "@reslope/contracts/i18n";

export const guideAddress = (base: string) => base.replace(/\/$/, "") + "/for-agents.md";

export function agentPrompt(base: string, t: Translator, siteName: string): string {
  return t("Read {url} and help me publish and share artifacts with {siteName}. If you need access, show me the link to approve.", { siteName, url: guideAddress(base) });
}
