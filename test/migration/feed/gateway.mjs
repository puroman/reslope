import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";

export async function startFeedGateway(t, basePath) {
  const traffic = [];
  const gateway = await startLocalGateway({ basePath, onRequest: route => traffic.push(route) });
  t.after(gateway.close);
  return { ...gateway, traffic };
}
