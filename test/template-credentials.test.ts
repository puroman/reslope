import { expect, it } from "vitest";
import { embeddedCredential, privateCredentialFile } from "@/lib/template-library";

it.each(["apiKey", "X-API-Key", "token", "secret", "client_secret", "authorization", "access_token"])(
  "rejects populated %s in connector requests and source", key => {
    const declaration = JSON.parse(JSON.stringify({ connectors: { app: { requests: { items: { variables: { [key]: "synthetic-value" } } } } } }));
    expect(embeddedCredential(JSON.stringify(declaration), "capabilities.json")).toBe(true);
    expect(embeddedCredential('const ' + key + ' = "synthetic-value"')).toBe(true);
  },
);

it("allows blank configuration examples and references but rejects embedded keys", () => {
  expect([".env.example", "service/.env.sample"].some(privateCredentialFile)).toBe(false);
  expect(privateCredentialFile("service/.env.production")).toBe(true);
  expect(embeddedCredential('API_KEY=\nTOKEN=\n# Use the account screen')).toBe(false);
  expect(embeddedCredential('TOKEN=synthetic-secret')).toBe(true);
  expect(embeddedCredential("token=state.next", "app.js")).toBe(false);
  expect(embeddedCredential("secret = ''", "sample.ini")).toBe(false);
  expect(embeddedCredential("password: no spaces or tabs", "manual.md")).toBe(false);
  expect(embeddedCredential("const password = 'sample value';", "settings.js")).toBe(true);
  expect(embeddedCredential('{"token":"null-do-not-ignore-this-prefix"}')).toBe(true);
  expect(embeddedCredential('{"token":"${SERVICE_TOKEN}","apiKey":"<key>"}')).toBe(false);
  expect(embeddedCredential('-----BEGIN PRIVATE KEY-----')).toBe(true);
});

it.each([
  "const password = form.password.value;", "if (token === null)", "Password: at least 8 characters",
  ":root { --token: #fff }", "Use Bearer authentication", "const token = getToken()", "const apiKey = process.env.API_KEY",
])("allows source without an embedded credential in %s", source => expect(embeddedCredential(source)).toBe(false));

it.each([
  ["secrets.yaml", "password: example-test-123"],
  ["local.ini", "client_secret = synthetic-example"],
  [".env.example", "export TOKEN=example-value"],
  ["widget.vue", "const token = 'demo-value'"],
  ["config.js", "const apiKey = 'example-only'"],
  ["NOTES", "Authorization: Bearer sample-token-123456789"],
  ["guide.md", "-----BEGIN EC PRIVATE KEY-----"],
  ["client.js", "const header = 'ahp_" + "x".repeat(32) + "'"],
])("checks credentials in %s", (file, text) => {
  expect(embeddedCredential(text, file)).toBe(true);
});
