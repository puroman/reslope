import { expect, it } from "vitest";
import { credentialRisk, embeddedCredential } from "@/lib/template-library";

it.each(["apiKey", "X-API-Key", "token", "secret", "client_secret", "authorization", "access_token"])(
  "rejects populated %s in connector requests and source", key => {
    const declaration = JSON.parse(JSON.stringify({ connectors: { app: { requests: { items: { variables: { [key]: "synthetic-value" } } } } } }));
    expect(credentialRisk(["index.html"], declaration)).toBe(true);
    expect(embeddedCredential('const ' + key + ' = "synthetic-value"')).toBe(true);
  },
);

it("allows blank configuration examples and references but rejects embedded keys", () => {
  expect(credentialRisk([".env.example", "service/.env.sample"], {})).toBe(false);
  expect(credentialRisk(["service/.env.production"], {})).toBe(true);
  expect(embeddedCredential('API_KEY=\nTOKEN=\n# Use the account screen')).toBe(false);
  expect(embeddedCredential('TOKEN=synthetic-secret')).toBe(true);
  expect(embeddedCredential('{"token":"${SERVICE_TOKEN}","apiKey":"<key>"}')).toBe(false);
  expect(embeddedCredential('-----BEGIN PRIVATE KEY-----')).toBe(true);
});
