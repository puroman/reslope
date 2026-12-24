import { useEffect, useState } from "react";
import type { ViewerAccessChoice, ViewerAccessState } from "@reslope/contracts/sharing-policy";
import { Banner, Select, SettingsItemSkeleton, SettingsRow, SettingsRows, SettingsSection } from "../design";
import { useUi } from "../runtime";
import { failureText } from "../sharing/sharing-request";
import { viewerAccessOptions } from "../sharing/viewer-access";

/** Whether viewers may edit, for every artifact of the organization that has no setting of its own. */
export default function TenantViewerAccess({ tenantId }: { tenantId: string }) {
  const { t, json } = useUi(), endpoint = `/api/v1/tenants/${encodeURIComponent(tenantId)}/viewer-access`;
  const [data, setData] = useState<ViewerAccessState | null>(null);
  const [error, setError] = useState(""), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    json<ViewerAccessState>(endpoint).then(next => { if (current) setData(next); }, failure => { if (current) setError(failureText(failure)); });
    return () => { current = false; };
  }, [endpoint, json]);
  async function save(viewerAccess: ViewerAccessChoice) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      setData(await json<ViewerAccessState>(endpoint, { method: "PUT", body: { viewerAccess } }));
      setSaved(true);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }
  return <SettingsSection title={t("Editing by viewers")} description={t("Applies now to every artifact that has no setting of its own.")}>
    {error && <Banner tone="danger" announce="assertive">{t(error)}</Banner>}
    <SettingsRows aria-busy={!data && !error}>
      {data ? <SettingsRow label={t("People who can open an artifact")}
        hint={t("Signed-in people can change the content. Each change is a new version. Title, sharing and deletion stay with the owner and editors.")}>
        <Select value={data.choice} disabled={busy} onChange={event => void save(event.target.value as ViewerAccessChoice)}>
          {viewerAccessOptions(data).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </Select>
      </SettingsRow> : !error && <SettingsItemSkeleton />}
    </SettingsRows>
    {saved && <Banner tone="success" announce="polite">{t("Sharing preferences saved")}</Banner>}
  </SettingsSection>;
}
