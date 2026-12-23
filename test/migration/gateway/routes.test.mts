import assert from "node:assert/strict";
import test from "node:test";
import { startFixtureApi, startWebProcess } from "../../../apps/web/test/fixtures.mts";
import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";
import { assertGatewayRoutes } from "../../../scripts/test-gateway-routes.mjs";

for (const basePath of ["", "/team/artifacts"]) {
  test(`the gateway route check passes the reference gateway and rejects a stripped consent route at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    const gateway = await startLocalGateway({ basePath });
    t.after(gateway.close);
    const web = await startWebProcess(t, api.apiUrl, { basePath, publicUrl: gateway.publicUrl });
    gateway.use({ api: api.apiUrl, web: web.origin });
    await assertGatewayRoutes(gateway.publicUrl);

    const consent = basePath + "/oauth/authorize";
    const stripping = (input: any, init: any) => {
      const url = new URL(input);
      if (url.pathname === consent || url.pathname.startsWith(consent + "/")) {
        url.pathname = basePath + (url.pathname.slice(consent.length) || "/");
      }
      return fetch(url, init);
    };
    await assert.rejects(assertGatewayRoutes(gateway.publicUrl, stripping), /\/oauth\/authorize rendered the home page/);
  });
}
