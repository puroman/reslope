import { expect, it } from "vitest";
import { embeddedCredential, privateCredentialFile } from "@/lib/template-library";

it.each(["apiKey", "X-API-Key", "token", "secret", "client_secret", "authorization", "access_token"])(
  "rejects populated %s in connector requests and source", key => {
    const declaration = JSON.parse(JSON.stringify({ connectors: { app: { requests: { items: { variables: { [key]: "synthetic-value" } } } } } }));
    expect(embeddedCredential(JSON.stringify(declaration), "capabilities.json")).toBe(true);
    expect(embeddedCredential('const ' + key + ' = "synthetic-value"', "app.js")).toBe(true);
  },
);

it("allows blank configuration examples and references but rejects embedded keys", () => {
  expect([".env.example", "service/.env.sample"].some(privateCredentialFile)).toBe(false);
  expect(privateCredentialFile("service/.env.production")).toBe(true);
  expect(privateCredentialFile("service/config.env")).toBe(true);
  expect(privateCredentialFile("prod.env.local")).toBe(true);
  expect(privateCredentialFile("local.env.example")).toBe(false);
  expect(embeddedCredential('API_KEY=\nTOKEN=\n# Use the account screen', ".env.example")).toBe(false);
  expect(embeddedCredential('TOKEN=synthetic-secret', ".env.example")).toBe(true);
  expect(embeddedCredential("token=state.next", "app.js")).toBe(false);
  expect(embeddedCredential("secret = ''", "sample.ini")).toBe(false);
  expect(embeddedCredential("password: no spaces or tabs", "manual.md")).toBe(false);
  expect(embeddedCredential("const password = 'sample value';", "settings.js")).toBe(true);
  expect(embeddedCredential('{"token":"null-do-not-ignore-this-prefix"}', "app.js")).toBe(true);
  expect(embeddedCredential('{"token":"${SERVICE_TOKEN}","apiKey":"<key>"}', "app.js")).toBe(false);
  expect(embeddedCredential('-----BEGIN PRIVATE KEY-----', "app.js")).toBe(true);
});

it.each([
  'Authorization: `Bearer ${token}`', '"Authorization": "Bearer " + token', 'Authorization: `Basic ${encoded}`',
  "const token = '${user.account", "const secret = \"",
  "This API uses Bearer authentication.", "<p>Requests use bearer authorization.</p>",
  'password: "Password is required"', '{"password": "Password"}', 'isNew ? "new-password" : "current-password"',
  'hidden ? "password" : "text"', '.sk-skeleton-loading-placeholder', 'const method = "password" === value',
  'const settings = { "authorization": "Bearer ${config.token}" }',
  'const css = { "--token": "22px" }', 'const input = document.querySelector("input[name=password]")',
  "const password = form.password.value;", "if (token === null)", "Password: at least 8 characters",
  ":root { --token: #fff }", "Use Bearer authentication", "const token = getToken()", "const apiKey = process.env.API_KEY",
])("allows source without an embedded credential in %s", source => expect(embeddedCredential(source, "app.js")).toBe(false));

it.each([
  ["auth.js", "const token = '" + "x".repeat(800) + "'"],
  [".env.sample", "export ACME_PRIVATE_KEY='" + "y".repeat(2048) + "'"],
  ["config.json", JSON.stringify({ apiKey: "x".repeat(513) })],
  ["prod.env", "PASSWORD=example-value"],
  ["config/app.env", "API_KEY=example-value"],
  ["config/app.env.example", "export DB_PASSWORD=example-value"],
  [".env.sample", "RESLOPE_API_KEY=example-value"],
  ["app.js", "const headers = {Authorization: `Bearer abc123def456ghi789`}"],
  ["app.js", "const headers = {Authorization: 'Basic c3ludGhldGlj'}"],
  ["app.js", "const password = 'a pass phrase with spaces'"],
  ["app.js", "const password = \"it's an example\""],
  ["app.js", "const secret = 'example value with a \"quote\"'"],
  ["app.js", "const secret = 'sk-" + "a".repeat(42) + "'"],
  ["notes.html", "<code>sk-proj-" + "X".repeat(48) + "</code>"],
  ["readme.txt", "Bearer abc123def456ghi789."],
  ["notes.txt", "sk-" + "aB".repeat(12)],
  ["header.js", "const x = 'Bearer " + "a.".repeat(2048) + "z'"],
  [".env.example", "PROD_AUTH_TOKEN='synthetic'"],
  ["capabilities.json", '{"password": "Password"}'],
  ["settings.ini", 'password: "Password"'],
  ["site.js", 'const password = "password"'],
  ["manual.md", 'Authorization: "Bearer actual-literal"'],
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
