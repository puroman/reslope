import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { clearToken, hostKey, readToken, resolveBaseUrl, writeStoredConfig, writeToken } from "../src/config.js";
import { it, put } from "./workspace.js";

const harbor = "https://harbor.example.test";
const inland = "http://lake.example.test:8080/";
const stored = (dir: string, key: string) => join(dir, "profile", "tokens", key);

it.each([
  ["https://Warehouse.Example:8443/team/files", "warehouse.example_8443"],
  ["http://127.0.0.1:4300", "127.0.0.1_4300"],
])("maps %s to a portable credential filename", (url, key) => {
  expect(hostKey(url)).toBe(key);
});

it("stores private files per address and signs out of only one server", ({ dir }) => {
  const pairs = [[harbor, "harbor.example.test"], [inland, "lake.example.test_8080"]];
  for (const [address, key] of pairs) writeToken(address, "ahp_" + key);
  for (const [address, key] of pairs) {
    expect(readToken(address)).toBe("ahp_" + key);
    expect(statSync(stored(dir, key)).mode & 0o777).toBe(0o600);
  }
  clearToken(harbor);
  expect(readToken(harbor)).toBeNull();
  expect(readToken(inland)).toBe("ahp_lake.example.test_8080");
});

it("gives an environment token priority over a stored one", ({ dir }) => {
  writeToken(harbor, "ahp_disk");
  vi.stubEnv("RESLOPE_TOKEN", "ahp_process");
  expect(readToken(harbor)).toBe("ahp_process");
  expect(readFileSync(stored(dir, hostKey(harbor)), "utf8")).toBe("ahp_disk");
});

it("leaves a different server's single-file credential untouched until its owner connects", ({ dir }) => {
  const old = put(dir, "profile/token", "ahp_previous\n");
  writeStoredConfig({ baseUrl: harbor });
  expect(readToken(inland)).toBeNull();
  expect(existsSync(old)).toBe(true);
  expect(readToken(harbor)).toBe("ahp_previous");
  expect(existsSync(old)).toBe(false);
  expect(readFileSync(stored(dir, "harbor.example.test"), "utf8")).toBe("ahp_previous");
});

it("adopts an unassigned credential on the first lookup only", ({ dir }) => {
  const old = put(dir, "profile/token", "ahp_first");
  expect(readToken(inland)).toBe("ahp_first");
  expect(existsSync(stored(dir, "lake.example.test_8080"))).toBe(true);
  expect(existsSync(old)).toBe(false);
  expect(readToken(harbor)).toBeNull();
});

it.each(["file:///library", "not an address"])("refuses %s as a remote base", address => {
  expect(() => resolveBaseUrl(address)).toThrow(/Base URL/);
});
