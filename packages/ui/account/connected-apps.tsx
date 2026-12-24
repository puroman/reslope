import { countText, formatDate } from "@reslope/contracts/i18n";
import { useUi } from "../runtime";
import AccessList from "./access-list";

type Connection = {
  id: string; clientName: string; clientHost: string | null;
  scope: string; connectedAt: number; lastUsedAt: number | null;
};

export default function ConnectedAppsCard() {
  const { locale, t } = useUi();
  function describe({ clientName, clientHost, scope, connectedAt }: Connection) {
    const title = clientHost ? clientName + " · " + clientHost : clientName;
    const scopes = scope.split(/\s+/);
    const access = scopes.includes("session") ? t("Full access")
      : scopes.includes("artifacts:write") ? t("Read and change") : t("Read only");
    const since = t("Connected {date}", { date: formatDate(connectedAt, locale) });
    return { title, detail: access + " · " + since };
  }

  return <AccessList resource="connections" describe={describe} label={t("Connected applications")}
    count={n => countText(t, n, "{n} application", "{n} applications")}
    action={t("Disconnect")} failure={t("Failed to disconnect the application")}
    empty={t("No applications are connected. Connect ChatGPT or another MCP client from the agent guide.")} />;
}
