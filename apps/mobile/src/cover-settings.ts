import { createArtifactClient } from "@reslope/client";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { isUsable, type Accounts, type Data } from "@/data";
import { jsonFile } from "@/files";
import { sender } from "@/request";

const file = jsonFile("cover-settings.json");
type Saved = { policies: Record<string, boolean>; disabled: string[] };

function load(): Saved {
  try {
    const { policies, disabled } = JSON.parse(file.read() ?? "");
    if (policies && typeof policies === "object" && Array.isArray(disabled)) {
      return { policies: Object.fromEntries(Object.entries(policies).filter(([, on]) => typeof on === "boolean")) as Record<string, boolean>,
        disabled: disabled.filter(id => typeof id === "string") };
    }
  } catch { /* No saved settings. */ }
  return { policies: {}, disabled: [] };
}

/** One public request for the active library, independent of the number of covers. A failed refresh leaves the last answer in place. */
export function useCoverSettings(accounts: Accounts | undefined, allowsHttp: boolean): Data["coverSettings"] {
  const [saved, setSaved] = useState(load);
  const current = accounts?.current;
  const server = current && isUsable(current, allowsHttp) ? current.baseUrl : undefined;
  useEffect(() => {
    if (!server) return;
    const client = createArtifactClient({ baseUrl: server, fetch: sender(server) as typeof fetch });
    let pending: AbortController | undefined;
    const refresh = () => {
      pending?.abort();
      const request = pending = new AbortController();
      const timer = setTimeout(() => request.abort(), 10_000);
      void client.instance(request.signal).then(instance => {
        if (request.signal.aborted) return;
        const allowed = instance.illustratedCovers ?? true;
        setSaved(old => old.policies[server] === allowed ? old : { ...old, policies: { ...old.policies, [server]: allowed } });
      }).catch(() => {}).finally(() => clearTimeout(timer));
    };
    refresh();
    const listener = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    return () => { listener.remove(); pending?.abort(); };
  }, [server, current?.id]);

  // Forget a signed-out account. Another account on the same server still needs its policy offline.
  useEffect(() => {
    if (!accounts || accounts.unreadable) return;
    const policies = Object.fromEntries(Object.entries(saved.policies).filter(([base]) => accounts.libraries.some(each => each.baseUrl === base)));
    const disabled = saved.disabled.filter(id => accounts.libraries.some(each => each.id === id));
    try { file.write(JSON.stringify({ policies, disabled })); } catch { /* Keep the choice until the app closes. */ }
  }, [accounts, saved]);

  const allowed = current && saved.policies[current.baseUrl];
  return {
    allowed, enabled: !!current && allowed === true && !saved.disabled.includes(current.id),
    setEnabled(on) {
      if (!current || !allowed) return;
      setSaved(old => {
        const disabled = old.disabled.filter(id => id !== current.id);
        if (!on) disabled.push(current.id);
        return { ...old, disabled };
      });
    },
  };
}
