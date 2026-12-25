import { expect, it } from "vitest";
import { API_VERSION, API_VERSION_HEADER } from "../src/api-paths.js";
import { ReslopeClient } from "../src/client.js";

function server(answer: (method: string, path: string, body: string) => Response) {
  const calls: string[] = [];
  const client = new ReslopeClient({ baseUrl: "https://example.test/hub", token: "fixture", retries: 0, fetch: async (url, init) => {
    const request = new Request(String(url), init);
    const path = new URL(request.url).pathname.slice("/hub".length);
    calls.push(request.method + " " + path);
    return answer(request.method, path, await request.text());
  } });
  return { client, calls };
}

it("falls back to the old addresses on a 0.2 server, and remembers it", async () => {
  const { client, calls } = server((_method, path, body) => {
    if (path.startsWith("/api/v1/")) return new Response("404 Not Found", { status: 404 });
    return Response.json({ slug: "report", title: "Renamed", received: body });
  });
  await expect(client.createPaste("<p>Report</p>", "Report")).resolves.toMatchObject({ received: expect.stringContaining("<p>Report</p>") });
  await client.rename("report", "Renamed");
  expect(calls).toEqual(["POST /api/v1/artifacts", "POST /api/sites", "PATCH /api/sites/report"]);
});

it("sends a multipart body again in full", async () => {
  const { client } = server((_method, path, body) => path.startsWith("/api/v1/")
    ? new Response("404 Not Found", { status: 404 }) : Response.json({ slug: "report", received: body }));
  await expect(client.createFile("page.html", new TextEncoder().encode("<p>File</p>"))).resolves
    .toMatchObject({ received: expect.stringContaining("<p>File</p>") });
});

it("takes a 404 from a current server as the answer", async () => {
  const { client, calls } = server(() => Response.json({ error: "site not found" }, { status: 404, headers: { [API_VERSION_HEADER]: API_VERSION } }));
  await expect(client.rename("gone", "Title")).rejects.toMatchObject({ status: 404, message: "site not found" });
  expect(calls).toEqual(["PATCH /api/v1/artifacts/gone"]);
});

it("never sends a change again to an old address once a newer server has answered", async () => {
  const { client, calls } = server(method => method === "GET" ? Response.json({ versions: [] }, { headers: { [API_VERSION_HEADER]: API_VERSION } })
    : new Response("404 Not Found", { status: 404 }));
  await client.listVersions("report");
  await expect(client.rename("report", "Title")).rejects.toMatchObject({ status: 404 });
  await expect(client.delete("report")).rejects.toMatchObject({ status: 404 });
  expect(calls).toEqual(["GET /api/v1/artifacts/report/versions", "PATCH /api/v1/artifacts/report", "DELETE /api/v1/artifacts/report"]);
});

it("does not take an answer without the new title for a success", async () => {
  const { client } = server(() => Response.json({}, { headers: { [API_VERSION_HEADER]: API_VERSION } }));
  await expect(client.rename("report", "Title")).rejects.toThrow(/did not confirm the new title/);
});

it("reports a 404 from a 0.2 server after one more try", async () => {
  const { client, calls } = server(() => Response.json({ error: "site not found" }, { status: 404 }));
  await expect(client.delete("gone")).rejects.toMatchObject({ status: 404, message: "site not found" });
  expect(calls).toEqual(["DELETE /api/v1/artifacts/gone", "DELETE /api/sites/gone"]);
});

it("does not send a write again after a redirect that may have run it", async () => {
  const { client, calls } = server((method) => method === "POST"
    ? new Response(null, { status: 303, headers: { location: "/hub/elsewhere" } }) : new Response("404 Not Found", { status: 404 }));
  await expect(client.createPaste("<p>Once</p>")).rejects.toMatchObject({ status: 404 });
  expect(calls).toEqual(["POST /api/v1/artifacts", "GET /elsewhere"]);
});
