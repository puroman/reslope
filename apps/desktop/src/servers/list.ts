import { createConnections, memoryStores, type Connection, type ConnectionStore, type SecretStore } from "@reslope/connections";
import { shortAddress, type Found } from "./check";

/** One line of the switcher. */
export interface Entry { id: string; name: string; address: string; account?: string; current: boolean; saved: boolean }

/** The servers in the switcher: those kept between starts, then those added for this run only. The app still clears what it stored for `removed` ones. */
export async function createServers(store: ConnectionStore, secrets: SecretStore = memoryStores().secrets, removed: string[] = []) {
  const kept = createConnections({ store, secrets });
  const forThisRun = createConnections(memoryStores());
  /** Removed, while the app still clears what it stored for them. */
  const leaving = new Set(removed);

  const connections = async () => [...await kept.list(), ...await forThisRun.list()].filter(({ id }) => !leaving.has(id));
  const keptAt = async (baseUrl: string) => (await kept.list()).find(item => item.baseUrl === baseUrl && !leaving.has(item.id));
  const isKept = async (id: string) => !!await kept.get(id);

  const last = await kept.current();
  let currentId = (last && leaving.has(last.id) ? (await connections())[0] : last)?.id ?? null;

  async function open(id: string): Promise<Connection | null> {
    const connection = (await connections()).find(item => item.id === id);
    if (!connection) return null;
    if (await isKept(id)) await kept.setCurrent(id);
    currentId = id;
    return connection;
  }

  /** Opens a server that is in the list for good. The same address is never listed twice, so one of this run is `replaced`, as by `remove`. */
  async function settle({ id, baseUrl }: Connection) {
    const opened = !!await open(id), temporary = opened && (await connections()).find(item => item.baseUrl === baseUrl && item.id !== id);
    if (temporary) leaving.add(temporary.id);
    return { opened, replaced: temporary ? temporary.id : undefined };
  }

  return {
    /** Those that stay in the list. Only they can have a person. */
    kept,
    keptAt,
    connections,
    settle,
    open,
    current: async () => (await connections()).find(item => item.id === currentId) ?? null,

    entries: async (): Promise<Entry[]> => {
      const ids = new Set((await kept.list()).map(item => item.id));
      return (await connections()).map(item => ({
        id: item.id, name: item.label, address: shortAddress(item), account: item.account.email ?? item.account.displayName, current: item.id === currentId, saved: ids.has(item.id),
      }));
    },

    /** Opens the server in the place that a number key stands for, counted from 1. */
    openAt: async (place: number) => {
      const connection = (await connections())[place - 1];
      return connection ? open(connection.id) : null;
    },

    /** Keeps a server and opens it. */
    add: async ({ baseUrl, allowInsecureHttp, name }: Found) =>
      settle(await keptAt(baseUrl) ?? await kept.add({ baseUrl, allowInsecureHttp, label: name })),

    addForThisRun: async (baseUrl: string) => {
      const added = await forThisRun.add({ baseUrl });
      const known = await keptAt(added.baseUrl);
      if (known) await forThisRun.remove(added.id);
      else await forThisRun.rename(added.id, shortAddress(added));
      return open((known ?? added).id);
    },

    /** Takes a server out of the list. The first one left becomes the current one. The file keeps it until `forget`. False if it is not in the list. */
    remove: async (id: string) => {
      const known = (await connections()).some(item => item.id === id);
      if (!known || leaving.has(id)) return false;
      leaving.add(id);
      if (currentId !== id) return true;
      const [next] = await connections();
      currentId = next?.id ?? null;
      // Without this the next start shows the first one left, too.
      if (next) await open(next.id).catch(() => {});
      return true;
    },

    /** The end of a removal, after everything else that the app stored for the server is gone. */
    forget: async (id: string) => {
      for (const list of [kept, forThisRun]) if (await list.get(id)) await list.remove(id);
      leaving.delete(id);
    },
  };
}

export type Servers = Awaited<ReturnType<typeof createServers>>;
