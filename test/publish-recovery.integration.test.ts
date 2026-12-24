import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { request as requestHttps } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const api = process.env.PUBLISH_E2E_URL;
const token = process.env.PUBLISH_E2E_TOKEN;

// Consume the first accepted commit in full, then close the client connection without a reply.
async function interruptCommit(base: string) {
  const target = new URL(base);
  const sent = { files: 0, commits: 0, dropped: false };
  const proxy = createServer((input, output) => {
    const upstream = new URL(input.url!, target);
    if (upstream.origin !== target.origin) return output.destroy();
    const path = upstream.pathname;
    const commit = path.endsWith("/commit");
    if (path.includes("/files/")) sent.files++;
    if (commit) sent.commits++;

    const send = target.protocol === "https:" ? requestHttps : request;
    const forward = send(upstream, {
      method: input.method, headers: { ...input.headers, host: target.host, origin: target.origin },
    }, response => {
      if (commit && !sent.dropped && response.statusCode! >= 200 && response.statusCode! < 300) {
        response.once("end", () => {
          sent.dropped = true;
          output.destroy();
        });
        response.resume();
        return;
      }
      output.writeHead(response.statusCode!, response.headers);
      response.pipe(output);
    });
    forward.on("error", () => output.destroy());
    input.pipe(forward);
  });
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const address = proxy.address();
  if (!address || typeof address === "string") throw new Error("Expected a local TCP port");
  return {
    url: "http://127.0.0.1:" + address.port,
    sent,
    close() {
      const closed = once(proxy, "close");
      proxy.close();
      proxy.closeAllConnections();
      return closed;
    },
  };
}

it.skipIf(!api || !token)("a second CLI process retrieves the committed gallery without sending any files again", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "gallery-"));
  const relay = await interruptCommit(api!);
  try {
    const album = join(workspace, "plates");
    await mkdir(album);
    await writeFile(join(album, "index.html"), "<h1>Expedition</h1>");
    for (let n = 0; n < 108; n++) await writeFile(join(album, "plate-" + n + ".jpg"), Buffer.alloc(265_000, n));

    const publish = () => promisify(execFile)(process.execPath, [
      "cli/bin/reslope.js", "--json", "publish", album, "--share", "none",
    ], {
      timeout: 90_000,
      env: { ...process.env, RESLOPE_TOKEN: token, RESLOPE_URL: relay.url, RESLOPE_CONFIG_DIR: join(workspace, "client") },
    });
    await expect(publish()).rejects.toThrow();
    const first = { files: 109, commits: 1, dropped: true };
    expect(relay.sent).toEqual(first);
    const output = await publish();
    expect(relay.sent).toEqual(first);
    const { slug } = JSON.parse(output.stdout);
    expect(slug).toBeTruthy();
    const info = await fetch(api + "/api/v1/artifacts/" + slug, { headers: { authorization: "Bearer " + token } });
    expect(info.status).toBe(200);
    expect((await info.json()).files).toHaveLength(109);
  } finally {
    await relay.close();
    await rm(workspace, { force: true, recursive: true });
  }
}, 120_000);
