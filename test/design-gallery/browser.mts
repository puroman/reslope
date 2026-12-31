import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import tailwindcss from "@tailwindcss/vite";
import { createServer } from "vite";
import { openChromium } from "../../apps/web/test/chromium.mts";

export async function openGallery(t: TestContext) {
  const server = await createServer({
    configFile: false,
    plugins: [tailwindcss()],
    optimizeDeps: { entries: ["test/design-gallery/index.html"] },
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false },
  });
  await server.listen();
  const browser = await openChromium(t).catch(async error => {
    await server.close();
    throw error;
  });
  t.after(() => server.close());
  const address = server.httpServer!.address();
  const url = `http://127.0.0.1:${(address as AddressInfo).port}/test/design-gallery/`;
  return { browser, url };
}
