import { createHash } from "node:crypto";
import { expect } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { it, put } from "./workspace.js";

it("credits a verified prefix once and repeats only the final range on connection loss", async ({ dir }) => {
  const prefix = "abc", tail = "XYZ";
  const archive = put(dir, "atlas.zip", prefix + tail);
  const sent: [string, string][] = [];
  const progress: number[] = [];
  const chunks = [{ bytes: prefix.length, sha256: createHash("sha256").update(prefix).digest("hex") }];
  const client = new ReslopeClient({
    baseUrl: "http://catalog.example.test", token: "fixture", sleep: async () => {},
    fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/auth/me") return Response.json({
        uploadLimits: { archiveChunks: 1, archiveChunkBytes: 4, maxBytes: 100, maxFileBytes: 100, maxFiles: 10 },
      });
      if (init?.method === "GET") return Response.json({ partialFiles: [{ path: "original", chunks }] });
      sent.push([url.search, await (init?.body as Blob).text()]);
      if (sent.length === 1) throw new TypeError("connection reset");
      return Response.json({ complete: true });
    },
  });
  await client.uploadArchiveChunks("ver_atlas", archive, count => progress.push(count));
  expect(sent).toEqual(Array(2).fill([expect.stringContaining("index=1&final=1"), tail]));
  expect(progress).toEqual([3, 6]);
});
