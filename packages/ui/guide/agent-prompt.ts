import type { Translator } from "@reslope/contracts/i18n";

export const guideAddress = (base: string) => base.replace(/\/$/, "") + "/for-agents.md";

export function agentPrompt(base: string, t: Translator, siteName: string): string {
  return t("Read {url} and help me host and share artifacts with {siteName}. First use this conversation to identify what I want to host; if it is not clear, ask me what I have or would like to create. If authorization is needed, show me the authorization link and continue the requested task after I approve.", { siteName, url: guideAddress(base) });
}
