import { importCli, type CliConfig } from "./import";
import { matches } from "./server";
import { connection, ConnectionError, decode, type Account, type Connection, type ConnectionInput, type ConnectionStore,
  type SecretStore, type State, type Tokens } from "./storage";

export { ConnectionError, memoryStores } from "./storage";
export type { Account, Connection, ConnectionInput, ConnectionStore, Secret, SecretStore, Tokens } from "./storage";
export type { CliConfig, ImportResult } from "./import";

export interface Options {
  store: ConnectionStore;
  secrets: SecretStore;
  createId?: () => string;
  now?: () => number;
}

/** Throws a `ConnectionError` to tell the caller of `refresh` why. Any other error reaches it without its text. */
export type Refresh = (tokens: Tokens, baseUrl: string) => Promise<Tokens>;

async function storage<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch { throw new ConnectionError("storage", "Connection storage failed"); }
}

function requireConnection(state: State, id: string) {
  const found = state.connections.find(item => item.id === id);
  if (!found) throw new ConnectionError("unknown", "Unknown connection");
  return found;
}

export function createConnections({ store, secrets, now = Date.now, createId = () => crypto.randomUUID() }: Options) {
  const refreshing = new Map<string, Promise<void>>();
  let queue = Promise.resolve();
  // Serialize storage operations within this instance. Network refreshes run outside the queue.
  function run<T>(operation: (state: State) => T | Promise<T>): Promise<T> {
    const result = queue.then(async () => operation(decode(await storage(() => store.read()))));
    queue = result.then(() => {}, () => {});
    return result;
  }
  const save = (state: State) => storage(() => store.write(JSON.stringify(state)));

  // Verify the binding before both reading and modifying an existing secret.
  async function read(item: Connection) {
    const secret = await storage(() => secrets.read(item.id));
    if (!secret) return null;
    if (secret.baseUrl !== item.baseUrl) throw new ConnectionError("storage", "Credential address mismatch");
    return { ...secret.tokens };
  }

  function write(item: Connection, tokens: Tokens) {
    return storage(() => secrets.write(item.id, { baseUrl: item.baseUrl, tokens: { ...tokens } }));
  }

  /** `beforeWrite` runs after the last read and can throw to stop the change. */
  function add(input: ConnectionInput, tokens?: Tokens, beforeWrite?: () => void) {
    return run(async state => {
      const item = connection(input, createId(), now());
      if (state.connections.some(row => row.id === item.id) || await storage(() => secrets.read(item.id))) {
        throw new ConnectionError("storage", "Connection id already in use");
      }
      beforeWrite?.();
      state.connections.push(item);
      state.currentId ??= item.id;
      if (tokens) await write(item, tokens);
      try { await save(state); } catch (error) {
        if (tokens) await storage(() => secrets.remove(item.id));
        throw error;
      }
      return item;
    });
  }

  function refresh(id: string, rotate: Refresh): Promise<void> {
    const existing = refreshing.get(id);
    if (existing) return existing;
    const pending = run(async state => {
      const item = requireConnection(state, id);
      return { item, tokens: await read(item) };
    }).then(async ({ item, tokens }) => {
      if (!tokens) throw new ConnectionError("no-tokens", "Missing tokens");
      let next: Tokens | undefined, failure: unknown;
      try { next = await rotate(tokens, item.baseUrl); } catch (error) {
        failure = error instanceof ConnectionError ? error : new ConnectionError("refresh", "Token refresh failed");
      }
      await run(state => {
        if (refreshing.get(id) !== pending || requireConnection(state, id).baseUrl !== item.baseUrl) {
          throw new ConnectionError("changed", "Connection changed during refresh");
        }
        // A failure says nothing about tokens that arrived meanwhile, so the check above comes first.
        if (!next) throw failure;
        return write(item, next);
      });
    }).finally(() => {
      if (refreshing.get(id) === pending) refreshing.delete(id);
    });
    refreshing.set(id, pending);
    return pending;
  }

  return {
    add,
    list: () => run(state => state.connections),
    get: (id: string) => run(state => state.connections.find(item => item.id === id) ?? null),
    current: () => run(state => state.connections.find(item => item.id === state.currentId) ?? null),
    setCurrent: (id: string) => run(state => {
      state.currentId = requireConnection(state, id).id;
      return save(state);
    }),
    rename: (id: string, label: string) => run(state => {
      const item = requireConnection(state, id);
      item.label = label;
      item.updatedAt = now();
      return save(state);
    }),
    remove: (id: string) => run(async state => {
      const item = requireConnection(state, id);
      const secret = await storage(() => secrets.read(id));
      if (secret?.baseUrl === item.baseUrl) await storage(() => secrets.remove(id));
      refreshing.delete(id);
      state.connections = state.connections.filter(item => item.id !== id);
      if (state.currentId === id) state.currentId = state.connections[0]?.id ?? null;
      await save(state);
    }),
    readTokens: (id: string) => run(state => read(requireConnection(state, id))),
    /** With an account, also brings the person's details up to date. Both change or neither. For `beforeWrite` see `add`. */
    replaceTokens: (id: string, tokens: Tokens, account?: Account, beforeWrite?: () => void) => run(async state => {
      const item = requireConnection(state, id), previous = await read(item);
      if (account) Object.assign(item, connection({ ...item, account }, id, item.createdAt, now()));
      beforeWrite?.();
      await write(item, tokens);
      if (account) try { await save(state); } catch (error) {
        await (previous ? write(item, previous) : storage(() => secrets.remove(id)));
        throw error;
      }
      refreshing.delete(id);
      return item;
    }),
    /** Signs the connection out here and keeps it in the list. */
    removeTokens: (id: string) => run(async state => {
      if (!await read(requireConnection(state, id))) return;
      await storage(() => secrets.remove(id));
      refreshing.delete(id);
    }),
    credentialsForRequest: (id: string, url: string) => run(async state => {
      const item = requireConnection(state, id);
      if (!matches(item.baseUrl, url)) throw new Error("Request outside connection");
      return (await read(item))?.accessToken ?? null;
    }),
    refresh,
    importCliConfig: (config: CliConfig) => importCli(config, add),
  };
}
