export function guideCommands(base: string, token = "YOUR_TOKEN") {
  const address = "'" + base.replaceAll("'", "'\\''") + "'";
  const endpoint = base.replace(/\/$/, "") + "/mcp";
  const cli = (action: string) => `reslope ${action} --base ${address}`;
  const config = (headers?: Record<string, string>) => JSON.stringify({ mcpServers: { reslope: { url: endpoint, headers } } }, null, 2);
  return {
    install: "npm ci --prefix cli && npm run build --prefix cli && npm install -g ./cli",
    login: cli("login"), verify: cli("whoami"), publish: cli("publish dist/") + " --share none",
    token: `export RESLOPE_URL=${address}\nprintf 'Token: '; read -r -s RESLOPE_TOKEN; printf '\\n'\nexport RESLOPE_TOKEN`,
    more: ["find", 'find "report"', "read YOUR_SITE_SLUG", "update YOUR_SITE_SLUG dist/"].map(cli).join("\n"),
    endpoint, cursor: config({ Authorization: "Bearer " + token }), cursorOauth: config(),
  };
}
