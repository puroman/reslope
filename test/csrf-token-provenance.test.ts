import { describe, expect, it } from "vitest";
import { changes, publication, refusedOrigins, siteRequests, withOrigin } from "./fixtures/site-requests";

siteRequests();

describe.each(changes)("%s with an anonymous owner cookie", action => {
  it.each(refusedOrigins)("rejects an invalid edit credential from $source", async ({ value }) => {
    const { change, owner } = await publication();
    const headers = withOrigin({ ...owner, "x-edit-token": "not-issued" }, value);
    expect((await change(action, headers)).status).toBe(401);
  });
});
