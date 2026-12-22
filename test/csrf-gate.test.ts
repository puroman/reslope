import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as begin } from "@/lib/application/uploads";
import { PUT as writeFile } from "@/lib/application/upload-file";
import { POST as finish } from "@/lib/application/upload-commit";
import { resetUploadSessionsForTests } from "@/lib/upload-session";
import { origin } from "./fixtures/browser-account";
import { changes, publication, refusedOrigins, send, siteRequests, withOrigin } from "./fixtures/site-requests";
import { updateSiteVisibility } from "./fixtures/stored";

siteRequests();

describe.each(changes)("Anonymous owner requests to %s", action => {
  it.each(refusedOrigins)("returns 401 for $source", async ({ value }) => {
    const { owner, change } = await publication();
    expect((await change(action, withOrigin(owner, value))).status).toBe(401);
  });

  it("accepts the application origin", async () => {
    const { owner, change } = await publication();
    expect((await change(action, withOrigin(owner, origin))).status).toBe(200);
  });
});

it("allows an edit credential alone to rename a site", async () => {
  const { token, change } = await publication();
  expect((await change("rename", token)).status).toBe(200);
});

it("allows an administrator to remove a site without a browser", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture-admin");
  const { change, site } = await publication();
  expect((await change("remove", { authorization: "Bearer fixture-admin" })).status).toBe(200);
  const { indexCurrentContent } = await import("@/lib/retrieval/content-index");
  expect(await indexCurrentContent(site.id, "metadata")).toBe("stale");
});

it("rechecks visibility when a visitor retries a copy with an origin", async () => {
  const { site, change } = await publication();
  expect((await change("copy", {})).status).toBe(401);
  await updateSiteVisibility(site.id, "private");
  expect((await change("copy", { origin })).status).toBe(404);
});

it("hides a private source from a visitor on this origin", async () => {
  const { site, change } = await publication();
  await updateSiteVisibility(site.id, "private");
  expect((await change("copy", { origin })).status).toBe(404);
});

describe("Upload requests", () => {
  afterEach(resetUploadSessionsForTests);

  it("accepts an edit credential alone to start another version", async () => {
    const { site, token } = await publication();
    expect((await begin(send("uploads", token, { slug: site.slug }))).status).toBe(201);
  });

  describe.each(["new site", "next version"])("%s", target => {
    async function upload() {
      const { site, owner } = await publication();
      const input = target === "new site" ? { title: "Sketch" } : { slug: site.slug };
      const open = (source?: string) => begin(send("uploads", withOrigin(owner, source), input));
      async function start() {
        const response = await open(origin);
        expect(response.status).toBe(201);
        const { versionId } = await response.json();
        const path = "uploads/" + versionId;
        function put(source?: string) {
          const body = "<title>Drawing</title>";
          const headers = {
            ...withOrigin(owner, source),
            "content-length": String(body.length), "content-type": "application/octet-stream",
          };
          const request = new Request(origin + "/api/" + path + "/files/index.html", { method: "PUT", body, headers });
          return writeFile(request, { params: Promise.resolve({ versionId, relpath: ["index.html"] }) });
        }
        function commit(source?: string) {
          return finish(send(path + "/commit", withOrigin(owner, source), {}), { params: Promise.resolve({ versionId }) });
        }
        return { put, commit };
      }
      return { open, start };
    }

    it.each(refusedOrigins)("rejects opening from $source", async ({ value }) => {
      const { open } = await upload();
      expect((await open(value)).status).toBe(401);
    });

    if (target === "next version") {
      it("checks every origin on consecutive opens for the same owner and site", async () => {
        const { open } = await upload();
        for (const { source, value } of refusedOrigins) {
          expect((await open(value)).status, source).toBe(401);
        }
      });
    } else {
      it("lets the same owner retry a new upload with the application origin", async () => {
        const { open, start } = await upload();
        expect((await open()).status).toBe(401);
        const { put, commit } = await start();
        expect((await put()).status).toBe(401);
        expect((await put(origin)).status).toBe(200);
        expect((await commit()).status).toBe(401);
        expect((await commit(origin)).status).toBe(201);
      });
    }

    it.each(refusedOrigins)("rejects a file from $source and accepts a retry", async ({ value }) => {
      const { start } = await upload();
      const { put, commit } = await start();
      expect((await put(value)).status).toBe(401);
      expect((await put(origin)).status).toBe(200);
      expect((await commit()).status).toBe(401);
      expect((await commit(origin)).status).toBe(201);
    });

    it.each(refusedOrigins)("rejects completion from $source and accepts a retry", async ({ value }) => {
      const { start } = await upload();
      const { put, commit } = await start();
      expect((await put(origin)).status).toBe(200);
      expect((await commit(value)).status).toBe(401);
      expect((await commit(origin)).status).toBe(201);
    });
  });
});

it.each(["site", "rollback", "fork", "edit", "uploads", "upload-access", "site-collection"])(
  "keeps %s behind the documented mutation check", route => {
    const source = readFileSync("src/lib/application/" + route + ".ts", "utf8");
    expect(source).toContain("assertMutationOrigin(request");
    if (route === "site-collection") {
      expect(source).toContain("assertMutationOrigin(request)");
      expect(source).not.toContain("csrfSafe");
      expect(readFileSync("src/content/publish-skill.md", "utf8")).toContain("Cookie-based mutating requests must carry `Origin`");
    }
  },
);
