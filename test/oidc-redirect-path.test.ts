import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config, __resetWarnedForTests } from "@/lib/config";
import { redirectUri } from "@/lib/oidc";

const base = "https://desk.example";
const standard = "/api/auth/callback";
const alias = "/v1/access/auth/oauth/callback";

beforeEach(() => {
  __resetWarnedForTests();
  vi.stubEnv("RESLOPE_PUBLIC_URL", base);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  __resetWarnedForTests();
});

it.each([
  ["default", undefined, standard],
  ["registered alias", alias, alias],
] as const)("publishes the %s callback under the external address", (_, path, expected) => {
  vi.stubEnv("RESLOPE_OIDC_REDIRECT_PATH", path);
  expect(config.oidcRedirectPath).toBe(expected);
  expect(redirectUri()).toBe(base + expected);
});

it.each([
  { key: "OIDC_REDIRECT_PATH", input: "/missing", read: () => config.oidcRedirectPath, fallback: standard },
  { key: "OIDC_REDIRECT_PATH", input: "/other?value=hidden-value", read: () => config.oidcRedirectPath, fallback: standard },
  { key: "EMA_TRUSTED_ISSUERS", input: "https://reader:hidden-value@desk.example", read: () => config.emaTrustedIssuers, fallback: [] },
  { key: "DEFAULT_VISIBILITY", input: "unknown", read: () => config.defaultVisibility, fallback: "private" },
])("discards invalid $key input (case %#) and keeps secrets out of diagnostics", ({ key, input, read, fallback }) => {
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("RESLOPE_" + key, input);
  expect(read()).toEqual(fallback);
  const output = warnings.mock.calls.flat().join(" ");
  expect(output).toContain("RESLOPE_" + key);
  expect(output).toMatch(/invalid/i);
  if (key === "OIDC_REDIRECT_PATH") expect(warnings).toHaveBeenCalledWith(expect.stringContaining("is invalid"));
  expect(output).not.toContain("hidden-value");
});
