import { useEffect, useState } from "react";
import { Banner, Button, SettingsItem, SettingsRows, SettingsSection, useConfirm } from "../design";
import { useUi } from "../runtime";
import { formatWhen } from "./format";

type Status = { revision: string; updatedAt: number };
export function PreviewKeySettings() {
  const { t, locale, json } = useUi();
  const { confirm } = useConfirm();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    json<Status>("/api/v1/admin/preview-key").then(setStatus).catch((e: Error) => setError(e.message));
  }, [json]);
  async function rotate() {
    if (!status) return;
    setBusy(true); setError(""); setSaved(false);
    try {
      setStatus(await json<Status>("/api/v1/admin/preview-key", { method: "POST", body: { revision: status.revision } }));
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
      try { setStatus(await json<Status>("/api/v1/admin/preview-key")); } catch { /* keep showing the first error */ }
    } finally { setBusy(false); }
  }
  return <SettingsSection aria-labelledby="preview-key-heading" title={<span id="preview-key-heading">{t("Preview access key")}</span>}
    description={t("Generated automatically and shared by all instances. The secret is never displayed.")}>
    <SettingsRows>
      <SettingsItem title={status ? <>{t("Last generated")}: {formatWhen(status.updatedAt, locale)}</> : t("Preview access key")}
        description={t("Rotation immediately invalidates existing preview credentials. Viewers can refresh to continue; share links and login sessions stay valid.")}>
        <Button disabled={!status || busy} onClick={async () => {
          setSaved(false);
          if (await confirm({ title: t("Rotate preview key"), description: t("Rotation immediately invalidates existing preview credentials. Viewers can refresh to continue; share links and login sessions stay valid."), confirmLabel: t("Confirm rotation") })) void rotate();
        }}>{t("Rotate preview key")}</Button>
      </SettingsItem>
    </SettingsRows>
    {saved && <Banner tone="success" announce="polite">{t("Preview key rotated. All instances now use the new key.")}</Banner>}
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
  </SettingsSection>;
}
