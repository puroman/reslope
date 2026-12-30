import { createArtifactClient } from "@reslope/client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isUsable, type Accounts, type Data, type Library } from "@/data";
import { jsonFile } from "@/files";
import { sender } from "@/request";

const policyFile = jsonFile("cover-policies.json");
const choiceFile = jsonFile("cover-choices.json");

function read(file: ReturnType<typeof jsonFile>): unknown {
  try { return JSON.parse(file.read() ?? ""); } catch { return undefined; }
}

function coverStore() {
  const permissions = read(policyFile), choices = read(choiceFile);
  const policies = new Map<string, boolean>();
  if (permissions && typeof permissions === "object") {
    for (const [base, on] of Object.entries(permissions)) if (typeof on === "boolean") policies.set(base, on);
  }
  const disabled = new Set<string>(Array.isArray(choices) ? choices.filter(id => typeof id === "string") : []);
  const listeners = new Set<() => void>(), temporary = new Set<string>();
  let revision = 0;
  function notify() {
    revision++;
    for (const listener of listeners) listener();
  }
  function savePolicies() {
    try { policyFile.write(JSON.stringify(Object.fromEntries(policies))); } catch {
      // A full phone must not bring back an old permission on the next offline start.
      try { policyFile.remove(); } catch { /* A locked phone may also refuse deletion. */ }
    }
  }
  function saveChoices(id?: string) {
    try { choiceFile.write(JSON.stringify([...disabled])); temporary.clear(); } catch {
      if (id) temporary.add(id);
    }
  }
  // Offline shows rows for several libraries at once, including different viewers of one server.
  const enabledFor = (library: Library) => policies.get(library.baseUrl) === true && !disabled.has(library.id);
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => revision,
    policy(base: string, allowed: boolean) {
      if (policies.get(base) === allowed) return;
      policies.set(base, allowed);
      savePolicies();
      notify();
    },
    // Keep a server's policy while another account on the same server still needs it offline.
    forgetMissing({ libraries }: Accounts) {
      const servers = policies.size, viewers = disabled.size;
      for (const base of policies.keys()) if (!libraries.some(each => each.baseUrl === base)) policies.delete(base);
      for (const id of [...disabled, ...temporary]) if (!libraries.some(each => each.id === id)) {
        disabled.delete(id);
        temporary.delete(id);
      }
      if (servers !== policies.size) savePolicies();
      if (viewers !== disabled.size) saveChoices();
      if (servers !== policies.size || viewers !== disabled.size) notify();
    },
    settings(current: Accounts["current"]): Data["coverSettings"] {
      const allowed = current && policies.get(current.baseUrl);
      return {
        allowed, temporary: !!current && temporary.has(current.id), enabled: !!current && enabledFor(current), enabledFor,
        setEnabled(on) {
          if (!current || !policies.get(current.baseUrl)) return;
          if (on) disabled.delete(current.id);
          else disabled.add(current.id);
          saveChoices(current.id);
          notify();
        },
      };
    },
  };
}

/** One public request for the active library, independent of the number of covers. A failed refresh leaves the last answer in place. */
export function useCoverSettings(accounts: Accounts | undefined, allowsHttp: boolean): Data["coverSettings"] {
  const [store] = useState(coverStore);
  useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    if (accounts && !accounts.unreadable) store.forgetMissing(accounts);
  }, [accounts, store]);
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
        store.policy(server, instance.illustratedCovers ?? true);
      }).catch(() => {}).finally(() => clearTimeout(timer));
    };
    refresh();
    const listener = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    return () => { listener.remove(); pending?.abort(); };
  }, [server, current?.id, store]);

  return store.settings(current);
}
