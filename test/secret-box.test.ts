import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { open, seal } from "@/lib/secret-box";

const setting = "RESLOPE_SECRET_KEYS";
const oldKey = "17".repeat(32);
const newKey = "b2".repeat(32);
const value = "provider-key-fixture-🔑";
const context = { artifactId: "site_123", connectorName: "events", host: "provider.example" };
const openError = new Error("Could not open the sealed provider key.");

beforeEach(() => vi.stubEnv(setting, `old:${oldKey}`));
afterEach(() => vi.unstubAllEnvs());

it("round-trips the value with a fresh nonce for each layer of every seal", () => {
  const first = seal(value, context);
  const second = seal(value, context);

  expect(first.keyVersion).toBe("old");
  expect(open(first, context)).toBe(value);
  expect(open(second, context)).toBe(value);
  const nonces = [first.sealed, first.wrappedKey, second.sealed, second.wrappedKey];
  expect(new Set(nonces.map((bytes) => bytes.subarray(0, 12).toString("hex"))).size).toBe(4);
});

it("seals with the first configured key and opens records by their stored key ID", () => {
  const oldRecord = seal(value, context);
  vi.stubEnv(setting, `new:${newKey}, old:${oldKey}`);
  const newRecord = seal(value, context);

  expect(newRecord.keyVersion).toBe("new");
  expect(open(oldRecord, context)).toBe(value);
  expect(open(newRecord, context)).toBe(value);

  vi.stubEnv(setting, `new:${newKey}`);
  expect(() => open(oldRecord, context)).toThrow(new Error("The master key for this provider key is unavailable."));
});

it("rejects a different master key under the same ID", () => {
  const record = seal(value, context);
  vi.stubEnv(setting, `old:${newKey}`);
  expect(() => open(record, context)).toThrow(openError);
});

it("authenticates the master key ID along with the context", () => {
  const record = seal(value, context);
  vi.stubEnv(setting, `old:${oldKey}, alias:${oldKey}`);
  expect(() => open({ ...record, keyVersion: "alias" }, context)).toThrow(openError);
});

it.each(["artifactId", "connectorName", "host"] as const)("rejects a change to %s", (field) => {
  const record = seal(value, context);
  expect(() => open(record, { ...context, [field]: "elsewhere" })).toThrow(openError);
});

it.each(["sealed", "wrappedKey"] as const)("rejects tampered ciphertext in %s", (field) => {
  const record = seal(value, context);
  const bytes = Buffer.from(record[field]);
  bytes[bytes.length - 1] ^= 1;
  expect(() => open({ ...record, [field]: bytes }, context)).toThrow(openError);
});

it("requires the master key setting to seal a provider key", () => {
  vi.stubEnv(setting, undefined);
  expect(() => seal(value, context)).toThrow(new Error("RESLOPE_SECRET_KEYS must be configured to seal provider keys."));
});

it.each([`old:${value}`, `old:${oldKey},old:${newKey}`, `old:${oldKey},`])(
  "rejects malformed key settings without exposing their contents (%#)",
  (invalidSetting) => {
    vi.stubEnv(setting, invalidSetting);
    expect(() => seal(value, context)).toThrow(new Error(
      "RESLOPE_SECRET_KEYS must be a comma-separated list of unique IDs and 64-digit hex keys in id:key format.",
    ));
  },
);

it("keeps plaintext out of errors even when passed as the stored key ID", () => {
  const record = seal(value, context);
  expect(() => open({ ...record, keyVersion: value }, context)).toThrow(new Error(
    "The master key for this provider key is unavailable.",
  ));
});

it.each([
  ["a nonce byte", 0],
  ["a tag byte", 12],
] as const)("rejects a change to %s in either layer", (_label, index) => {
  const record = seal(value, context);
  for (const field of ["sealed", "wrappedKey"] as const) {
    const bytes = Buffer.from(record[field]);
    bytes[index] ^= 1;
    expect(() => open({ ...record, [field]: bytes }, context)).toThrow(openError);
  }
});

it("rejects truncated records and layers taken from another record", () => {
  const record = seal(value, context);
  const other = seal(value, context);
  expect(() => open({ ...record, sealed: record.sealed.subarray(0, 27) }, context)).toThrow(openError);
  expect(() => open({ ...record, wrappedKey: other.wrappedKey }, context)).toThrow(openError);
  expect(() => open({ ...record, sealed: record.wrappedKey, wrappedKey: record.sealed }, context)).toThrow(openError);
});

it("reports a missing master key setting when opening", () => {
  const record = seal(value, context);
  vi.stubEnv(setting, undefined);
  expect(() => open(record, context)).toThrow(new Error("The master key for this provider key is unavailable."));
});

it.each(["artifactId", "connectorName", "host"] as const)("explains an empty %s instead of a sealing failure", (field) => {
  const contextError = new Error("Provider key context requires an artifact ID, connector name and host.");
  expect(() => seal(value, { ...context, [field]: "" })).toThrow(contextError);
  const record = seal(value, context);
  expect(() => open(record, { ...context, [field]: "" })).toThrow(contextError);
});
