import { createConnections, memoryStores, type Connection, type ConnectionStore } from "@reslope/connections";
import { shortAddress, type Found } from "./check";

/** One line of the switcher. */
export interface Entry { id: string; name: string; address: string; current: boolean; saved: boolean }

/** The servers in the switcher: those kept between starts, then those added for this run only. */
export async function createServers(store: ConnectionStore) {
  const kept = createConnections({ ...memoryStores(), store });
  const forThisRun = createConnections(memoryStores());
  let currentId = (await kept.current())?.id ?? null;

  const connections = async () => [...await kept.list(), ...await forThisRun.list()];
  const isKept = async (id: string) => !!await kept.get(id);

  async function open(id: string): Promise<Connection | null> {
    const connection = (await connections()).find(item => item.id === id);
    if (!connection) return null;
    if (await isKept(id)) await kept.setCurrent(id);
    currentId = id;
    return connection;
  }

  return {
    connections,
    open,
    current: async () => (await connections()).find(item => item.id === currentId) ?? null,

    entries: async (): Promise<Entry[]> => {
      const ids = new Set((await kept.list()).map(item => item.id));
      return (await connections()).map(item => ({
        id: item.id, name: item.label, address: shortAddress(item), current: item.id === currentId, saved: ids.has(item.id),
      }));
    },

    /** Opens the server in the place that a number key stands for, counted from 1. */
    openAt: async (place: number) => {
      const connection = (await connections())[place - 1];
      return connection ? open(connection.id) : null;
    },

    /** Keeps a server and opens it. The same address is never listed twice. */
    add: async ({ baseUrl, allowInsecureHttp, name }: Found) => {
      const same = (item: Connection) => item.baseUrl === baseUrl;
      const known = (await kept.list()).find(same) ?? await kept.add({ baseUrl, allowInsecureHttp, label: name });
      const temporary = (await forThisRun.list()).find(same);
      if (temporary) await forThisRun.remove(temporary.id);
      return open(known.id);
    },

    addForThisRun: async (baseUrl: string) => {
      const added = await forThisRun.add({ baseUrl });
      const known = (await kept.list()).find(item => item.baseUrl === added.baseUrl);
      if (known) await forThisRun.remove(added.id);
      else await forThisRun.rename(added.id, shortAddress(added));
      return open((known ?? added).id);
    },

    /** The first server left becomes the current one. */
    remove: async (id: string) => {
      await (await isKept(id) ? kept : forThisRun).remove(id);
      if (currentId === id) currentId = (await connections())[0]?.id ?? null;
    },
  };
}

export type Servers = Awaited<ReturnType<typeof createServers>>;
