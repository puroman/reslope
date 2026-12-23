import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { beginLogin, completeLogin } from "@/lib/oidc";
import { mountAt, origin, pair } from "./fixtures/browser-account";
import { loginProvider } from "./fixtures/login-provider";

const provider = loginProvider();
const path = "/library";
const callback = origin + path + "/api/auth/callback";

async function start(verified = true) {
  const home = process.env.RESLOPE_PUBLIC_URL!;
  const grant = await beginLogin(new Request(home + "/api/auth/login"), path + "/me");
  const params = new URL(grant.url).searchParams;
  const code = provider.authorize(params, { sub: "traveller", email: "guest@mail.example", email_verified: verified });
  const request = new Request(callback, { headers: { cookie: pair(grant.cookie) } });
  return { params, finish: () => completeLogin(request, code, params.get("state")!) };
}

it("sends the mounted callback and matching verifier at exchange", async () => {
  mountAt(path);
  const { params, finish } = await start();
  expect(params.get("redirect_uri")).toBe(callback);
  expect(await finish()).toMatchObject({ subject: "traveller", email: "guest@mail.example", emailVerified: true, returnTo: path + "/me" });
  expect(provider.forms).toHaveLength(1);
  const [form] = provider.forms;
  expect(form.get("redirect_uri")).toBe(callback);
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(params.get("code_challenge"));
});

it.each(["host", "mount", "host and mount"])("stops before exchange if the %s changes with the cookie intact", async change => {
  if (change !== "mount") {
    const originalMount = change === "host" ? path : "";
    mountAt(originalMount);
    vi.stubEnv("RESLOPE_PUBLIC_URL", "https://earlier.example" + originalMount);
  }
  const { finish } = await start();
  mountAt(path);
  await expect(finish()).rejects.toThrow(/callback does not match/);
  expect(provider.forms).toHaveLength(0);
});

it("omits an unverified address from the mounted login result", async () => {
  mountAt(path);
  const { finish } = await start(false);
  expect(await finish()).toMatchObject({ subject: "traveller", email: null, emailVerified: false });
});
