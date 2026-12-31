import { createConnections, memoryStores, type Account, type Connection, type ConnectionStore, type SecretStore } from "@reslope/connections";
import { shortAddress, type Found } from "./check";

/** One line of the switcher. `here` is the library on this computer. `title` tells it from all others in one line of text, and `shared` says that the server is there with another account too. */
export interface Entry { id: string; name: string; address: string; account?: string; title: string; shared: boolean; current: boolean; saved: boolean; here?: true }

/** The server part of a menu title or a transfer destination. Accounts on one server share its address. */
export function serverTitle(item: Connection, list: Connection[]) {
  const { label, baseUrl } = item, address = shortAddress(item);
  return address !== label && list.some(other => other.label === label && other.baseUrl !== baseUrl) ? `${label} · ${address}` : label;
}

/** The accounts of one server stand together, so that every menu has one order and the number keys follow it. */
const together = (list: Connection[]) => [...Map.groupBy(list, item => item.baseUrl).values()].flat();

/** The servers in the switcher: those kept between starts, then those added for this run only. The app still clears what it stored for `removed` ones. `here` is the library on this computer, which stands first and is no server that a person can sign in to or remove. */
export async function createServers(nameOf: (account: Account) => string | undefined, store: ConnectionStore, secrets: SecretStore = memoryStores().secrets, removed: string[] = [], here?: { connection: Connection; about: string; shown: boolean }) {
  const kept = createConnections({ store, secrets });
  const forThisRun = createConnections(memoryStores());
  /** Removed, while the app still clears what it stored for them. */
  const leaving = new Set(removed);

  const connections = async () => together([...await kept.list(), ...await forThisRun.list()].filter(({ id }) => !leaving.has(id)));
  /** The accounts on a server, the one that is shown first. */
  const keptAt = async (baseUrl: string) => (await kept.list()).filter(item => item.baseUrl === baseUrl && !leaving.has(item.id))
    .sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId));
  const isKept = async (id: string) => !!await kept.get(id);

  const last = await kept.current();
  let currentId = here?.shown ? here.connection.id : (last && leaving.has(last.id) ? (await connections())[0] : last)?.id ?? null;

  /** Notes for the next start which server is shown. Only a caller with `mustSave` hears that it could not, because the server can be shown all the same. */
  async function open(id: string, mustSave = false): Promise<Connection | null> {
    const save = async (id: string) => { if (await isKept(id)) await kept.setCurrent(id).catch(error => { if (mustSave) throw error; }); };
    if (here && id === here.connection.id) {
      currentId = id;
      return here.connection;
    }
    const connection = (await connections()).find(item => item.id === id);
    if (!connection) return null;
    await save(id);
    // It can have been removed meanwhile, and then the one from before stays on the screen.
    if (leaving.has(id)) {
      if (currentId) await save(currentId);
      return null;
    }
    currentId = id;
    return connection;
  }

  /** Opens a server that is in the list for good. One of this run at the same address is `replaced`, as by `remove`. Other accounts on the server stay. */
  async function settle({ id, baseUrl }: Connection) {
    const opened = !!await open(id, true), temporary = opened && (await forThisRun.list()).find(item => item.baseUrl === baseUrl && !leaving.has(item.id));
    if (temporary) leaving.add(temporary.id);
    return { opened, replaced: temporary ? temporary.id : undefined };
  }

  return {
    /** Those that stay in the list. Only they can have a person. */
    kept,
    keptAt,
    connections,
    settle,
    open: (id: string) => open(id),
    current: async () => here && currentId === here.connection.id ? here.connection : (await connections()).find(item => item.id === currentId) ?? null,

    entries: async (): Promise<Entry[]> => {
      const ids = new Set((await kept.list()).map(item => item.id)), list = await connections(), seen = new Map<string, number>();
      const servers = list.map((item): Entry => {
        const { id, baseUrl, label: name } = item, address = shortAddress(item), others = list.filter(other => other.id !== id);
        let account = nameOf(item.account);
        const same = seen.get(baseUrl + " " + account) ?? 0, shared = others.some(other => other.baseUrl === baseUrl);
        seen.set(baseUrl + " " + account, same + 1);
        // Two guests can have the same name, or none.
        if (account && same) account += ` (${same + 1})`;
        const title = [serverTitle(item, list), shared && (account ?? address)];
        return { id, name, address, account, title: title.filter(Boolean).join(" · "), shared, current: id === currentId, saved: ids.has(id) };
      });
      if (!here) return servers;
      const { id, label: name } = here.connection;
      return [{ id, name, address: here.about, title: list.some(({ label }) => label === name) ? `${name} · ${here.about}` : name, shared: false, current: id === currentId, saved: true, here: true }, ...servers];
    },

    /** Opens the server in the place that a number key stands for, counted from 1. */
    openAt: async (place: number) => {
      const connection = [...here ? [here.connection] : [], ...await connections()][place - 1];
      return connection ? open(connection.id) : null;
    },

    /** Opens the next one in the list, or the one before it. After the last one comes the first. */
    openBeside: async (step: 1 | -1) => {
      const list = [...here ? [here.connection] : [], ...await connections()], at = list.findIndex(({ id }) => id === currentId);
      return at < 0 || list.length < 2 ? null : open(list.at((at + step) % list.length)!.id);
    },

    /** Keeps a server and opens it. */
    add: async ({ baseUrl, allowInsecureHttp, name }: Found) =>
      settle((await keptAt(baseUrl))[0] ?? await kept.add({ baseUrl, allowInsecureHttp, label: name })),

    addForThisRun: async (baseUrl: string) => {
      const added = await forThisRun.add({ baseUrl });
      const known = (await keptAt(added.baseUrl))[0] ?? (await forThisRun.list()).find(({ id, baseUrl }) => id !== added.id && baseUrl === added.baseUrl && !leaving.has(id));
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
