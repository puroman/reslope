import { expect, it } from "vitest";
import { configureProvider, member, origin, signIn } from "./fixtures/browser-account";
import { setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";
import { publication, refusedOrigins, siteRequests, withOrigin } from "./fixtures/site-requests";

siteRequests();
const proxy = { "x-forwarded-proto": "https" };

it.each([...refusedOrigins, { source: "the editor", value: origin }])("checks a signed-in save from $source", async ({ value }) => {
  const { site, change } = await publication(false);
  const { id } = await member();
  expect(await setSiteOwnerIfUnowned(site.id, id)).toBe(true);
  const { credential } = await signIn(id, "session", new Request(origin, { headers: proxy }));
  const headers = { ...proxy, cookie: credential };
  const response = await change("save", withOrigin(headers, value));
  expect(response.status).toBe(value === origin ? 200 : 401);
  if (value === undefined) {
    const retry = await change("save", withOrigin(headers, origin));
    expect(retry.status).toBe(200);
  }
});

it("accepts a direct save using only the site's edit credential", async () => {
  configureProvider(false);
  const { token, change } = await publication(false);
  expect((await change("save", { ...proxy, ...token })).status).toBe(200);
});
