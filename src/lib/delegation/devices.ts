import { scopedLifetime, scopeList, scopeText, type TokenScope } from "./token-scopes";

interface DeviceStore {
  now(): number;
  lifetime: number;
  interval: number;
  userCode(): string;
  deviceCode(): string;
  secret(): string;
  hash(value: string): string;
  collision(error: unknown): boolean;
  insertDeviceGrant(data: { deviceCode: string; userCode: string; createdAt: number; expiresAt: number; name: string | null; scopes: string | null }): Promise<void>;
  getPendingDeviceGrant(code: string, time: number): Promise<Pick<Grant, "name" | "scopes"> | null>;
  approveDeviceGrant(code: string, user: string, time: number, extra?: { scopes: string; expiresAt: number }): Promise<boolean>;
  getDeviceGrant(key: string): Promise<Grant | null>;
  redeemDeviceGrant(key: string, token: { id: string; name: string }, time: number): Promise<string | null>;
  getUser(id: string): Promise<{ email: string | null; displayName: string | null } | null>;
}

interface Grant {
  status: "pending" | "approved" | "consumed";
  expiresAt: number; name: string | null; scopes: string | null; tokenExpiresAt: number | null;
}

export function devices(store: DeviceStore) {
  async function start({ name = null, scopes = null }: { name?: string | null; scopes?: string | null } = {}) {
    const createdAt = store.now(), device_code = store.deviceCode();
    const row = { createdAt, expiresAt: createdAt + store.lifetime, deviceCode: store.hash(device_code), name, scopes };
    for (let retries = 2; ; retries--) {
      const user_code = store.userCode();
      try {
        await store.insertDeviceGrant({ ...row, userCode: user_code });
        return { device_code, user_code, interval: store.interval, expires_in: Math.floor(store.lifetime / 1000), scopes: scopeList(scopes) };
      } catch (error) {
        if (!retries || !store.collision(error)) throw error;
      }
    }
  }

  /** `confirmed` holds the powers that the person has seen. An ordinary request needs none. */
  async function approve(value: string, user: string, confirmed: unknown, holds: (scope: TokenScope) => Promise<boolean>) {
    const letters = value.toUpperCase().replace(/[^0-9A-Z]/g, "");
    if (letters.length !== 8) return "malformed";
    const code = letters.slice(0, 4) + "-" + letters.slice(4);
    const now = store.now(), pending = await store.getPendingDeviceGrant(code, now);
    if (!pending) return "code_invalid";
    const { name, scopes } = pending, expiresAt = now + scopedLifetime;
    if (scopes) {
      for (const scope of scopeList(scopes)) if (!await holds(scope)) return { code: "role_required", scope } as const;
      if (scopeText(confirmed) !== scopes) return { code: "confirm_scopes", name, scopes: scopeList(scopes), expiresAt } as const;
    }
    return await store.approveDeviceGrant(code, user, now, scopes ? { scopes, expiresAt } : undefined) ? "approved" : "code_invalid";
  }

  async function poll(value: string) {
    if (!value) return { error: "Supply device_code" };
    const key = store.hash(value);
    const row = await store.getDeviceGrant(key);
    if (!row) return { error: "Unrecognized device_code" };
    const used = { error: "Device authorization already claimed" };
    if (row.status === "consumed") return used;
    const now = store.now();
    if (now >= row.expiresAt) return { status: "expired" };
    if (row.status === "pending") return { status: "pending" };
    const token = store.secret();
    const name = "Device authorization · " + new Date(now).toISOString().slice(0, 10);
    // Redemption consumes the grant and saves the token in one transaction.
    const owner = await store.redeemDeviceGrant(key, { id: store.hash(token), name }, now);
    if (!owner) {
      const latest = await store.getDeviceGrant(key);
      if (latest && latest.status !== "consumed" && latest.expiresAt <= store.now()) return { status: "expired" };
      return used;
    }
    const user = await store.getUser(owner);
    return { status: "approved", token, scopes: scopeList(row.scopes), expiresAt: row.tokenExpiresAt,
      user: { displayName: user?.displayName ?? null, email: user?.email ?? null } };
  }
  return { start, approve, poll };
}
