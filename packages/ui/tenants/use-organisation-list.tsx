import { useCallback, useLayoutEffect, useState } from "react";
import { useAdminData } from "../admin/use-admin-data";
import { Banner, Button } from "../design";
import { useUi } from "../runtime";

// A write can finish after the initiating tab was unmounted. Refresh the
// current readers of that list, including a tab opened again in the meantime.
const readers = new Set<(changed: string) => Promise<void> | undefined>();

export function useOrganisationList<T>(route: string) {
  const { data, error, reload } = useAdminData<T>(route);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState<Promise<void>>();
  const refresh = useCallback(() => {
    const request = reload();
    setPending(request);
    return request.then(() => setPending(latest => latest === request ? undefined : latest));
  }, [reload]);

  useLayoutEffect(() => {
    function changed(path: string) {
      if (route !== path) return;
      setSaved(true);
      return refresh();
    }
    readers.add(changed);
    return () => { readers.delete(changed); };
  }, [route, refresh]);

  async function afterSave() {
    await Promise.all(Array.from(readers, notify => notify(route)));
  }
  return { data: error ? undefined : data, error, reading: Boolean(pending), saved, setSaved, refresh, afterSave };
}

export function ListError({ error, saved, retry }: { error: string; saved: boolean; retry: () => void }) {
  const { t } = useUi();
  return <Banner tone="danger" announce="assertive" actions={<Button size="sm" onClick={retry}>{t("Retry")}</Button>}>
    {saved && <>{t("Saved, but the list could not be loaded.")} </>}{t(error)}
  </Banner>;
}
