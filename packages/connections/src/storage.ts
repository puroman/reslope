import { server } from "./server";

export interface Account {
  subject?: string;
  email?: string;
  displayName?: string;
}

export interface ConnectionInput {
  baseUrl: string;
  allowInsecureHttp?: boolean;
  account?: Account;
  label?: string;
}

export interface Connection {
  id: string;
  baseUrl: string;
  origin: string;
  allowInsecureHttp: boolean;
  account: Account;
  label: string;
  createdAt: number;
  updatedAt: number;
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

export interface ConnectionStore {
  read(): Promise<string | null>;
  write(json: string): Promise<void>;
}

export interface Secret {
  baseUrl: string;
  tokens: Tokens;
}

export interface SecretStore {
  read(id: string): Promise<Secret | null>;
  write(id: string, secret: Secret): Promise<void>;
  remove(id: string): Promise<void>;
}

export function memoryStores(): { store: ConnectionStore; secrets: SecretStore } {
  let json: string | null = null;
  const entries = new Map<string, Secret>();
  return {
    store: {
      async read() { return json; },
      async write(value) { json = value; },
    },
    secrets: {
      async read(id) { return entries.get(id) ?? null; },
      async write(id, value) { entries.set(id, value); },
      async remove(id) { entries.delete(id); },
    },
  };
}

export interface State {
  version: 1;
  currentId: string | null;
  connections: Connection[];
}

// Project the same allowlist on input and disk reads. Extra properties (even
// those nested in account) must never reach a list, export or subsequent write.
export function connection(input: ConnectionInput, id: string, createdAt: number, updatedAt = createdAt): Connection {
  const address = server(input.baseUrl, input.allowInsecureHttp);
  const { subject, email, displayName } = input.account ?? {};
  const label = input.label ?? email ?? displayName ?? address.baseUrl;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(id) ||
    !Number.isFinite(createdAt) || !Number.isFinite(updatedAt) || typeof label !== "string" ||
    [subject, email, displayName].some(field => field !== undefined && typeof field !== "string")) {
    throw new Error("Invalid connection");
  }
  return { ...address, id, account: { subject, email, displayName }, label, createdAt, updatedAt };
}

export function decode(raw: string | null): State {
  const empty: State = { version: 1, connections: [], currentId: null };
  if (!raw) return empty;
  let data;
  try { data = JSON.parse(raw); } catch { return empty; }
  if (typeof data?.version === "number" && data.version > 1) throw new Error("Unsupported connection list version");
  if (!Array.isArray(data?.connections) || ![undefined, 1].includes(data.version)) return empty;
  const ids = new Set<string>();
  const connections: Connection[] = [];
  try {
    for (const item of data.connections) {
      if (ids.has(item.id)) return empty;
      connections.push(connection(item, item.id, item.createdAt, item.updatedAt));
      ids.add(item.id);
    }
  } catch { return empty; }
  // The unversioned format had no explicit selection.
  const currentId = data.version === 1 && ids.has(data.currentId) ? data.currentId : connections[0]?.id ?? null;
  return { version: 1, connections, currentId };
}
