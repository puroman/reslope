export const AGENT_HELP_HEADER = "Artifact-Agent-Help";

export function agentRecovery(base: string, status: number, t = (message: string) => message) {
  const messages: string[] = [];
  const accessError = [401, 403, 404].includes(status);
  if (accessError) {
    messages.push(t("For a /s/slug link, use the existing connector for this site and call reslope_read with that slug and any requested version_id. If access still fails with the intended account, check the address and its permissions."));
  }
  messages.push(
    t("To connect an agent, add {base}/mcp as a remote HTTP MCP server in the client and complete its OAuth flow."),
    t("For direct HTTP, reuse credentials for this site. If needed, POST {base}/api/v1/device/start, show the returned verification_url for approval, then POST the device_code as JSON to {base}/api/v1/device/poll at the returned interval. Use the approved token as a Bearer credential."),
  );
  if (accessError) {
    messages.push(t("To read a /s/slug link over HTTP, GET {base}/api/v1/artifacts/slug/text with that credential, preserving any version query parameter."));
  }
  messages.push(
    t("For a /v/token share, GET {base}/api/v1/shares/token with any original version query. If it returns kind=read, call reslope_read with the returned slug, version.id as version_id, and the original token as share_token. If it returns kind=login, retry with the intended account."),
    t("For kind=passcode, POST the supplied passcode as the JSON field passcode to {base}/api/v1/shares/token/unlock. Save the response cookie in an HTTP cookie jar. Using that jar, repeat the share GET with its original version query, then GET {base}/api/v1/artifacts/slug/text?version_id=ID using the returned slug and version.id and the header X-Artifact-Share set to the original token."),
  );
  return messages.map(message => message.replaceAll("{base}", () => base)).join(" ");
}
