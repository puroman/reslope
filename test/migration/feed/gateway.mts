import type { TestContext } from "node:test";
import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";

interface GatewayRequest { pathname: string; backend: "api" | "web"; accept?: string }

export async function startFeedGateway(t: Pick<TestContext, "after">, basePath: string) {
  const traffic: GatewayRequest[] = [];
  const gateway = await startLocalGateway({ basePath, onRequest: (route: GatewayRequest) => traffic.push(route) } as Parameters<typeof startLocalGateway>[0]);
  t.after(gateway.close);
  return { ...gateway, traffic };
}
