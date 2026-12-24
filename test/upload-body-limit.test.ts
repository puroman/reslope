import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as edit } from "@/lib/application/edit";
import { POST as create } from "@/lib/application/site-collection";
import { POST as replace } from "@/lib/application/versions";
import { getSite } from "@/lib/db-sites";
import { createSite } from "@/lib/sites";

const collection = "http://localhost/api/v1/artifacts";
const largePage = "<h1>" + "x".repeat(4096) + "</h1>";
const json = (fields: object) => new TextEncoder().encode(JSON.stringify(fields));
const limit = (n: number) => vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", String(n));

afterEach(() => { vi.unstubAllEnvs(); });

function delivery(data: Uint8Array, extra: Record<string, string> = {}, path = collection) {
  const cancelled = vi.fn();
  const pieces = 64;
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    cancel: cancelled,
    pull(controller) {
      if (sent === data.length) return controller.close();
      const chunk = data.subarray(sent, sent + pieces);
      sent += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const init = { method: "POST", headers: { "content-type": "application/json", ...extra }, body, duplex: "half" };
  return {
    request: new Request(path, init),
    cancelled,
    assertStopped() {
      expect(cancelled).toHaveBeenCalledOnce();
      expect(sent).toBeLessThan(data.length);
    },
  };
}

describe("An inline publication has a byte budget", () => {
  const oversized = json({ mode: "paste", html: largePage });

  it.each(["absent", "understated"])("stops a long JSON stream with an %s length", async length => {
    limit(128);
    const input = delivery(oversized, length === "absent" ? {} : { "content-length": "1" });
    expect((await create(input.request)).status).toBe(413);
    input.assertStopped();
  });

  it("gives the same size and recovery advice whether the header or the stream reveals the overflow", async () => {
    limit(128);
    const bytes = json({ mode: "paste", html: "x".repeat(4096) });
    const declared = delivery(bytes, { "content-length": String(bytes.length) });
    const streamed = delivery(bytes);
    const early = await create(declared.request);
    const late = await create(streamed.request);
    expect(early.status).toBe(413);
    expect(late.status).toBe(413);
    expect(declared.request.bodyUsed).toBe(false);
    const advice = await early.json();
    expect(await late.json()).toEqual(advice);
    expect(advice).toMatchObject({ limitBytes: 128, code: "inline_upload_too_large", effect: "none", recovery: "upload_files" });
    expect(advice.error).toContain("0.0001220703125 MiB (128 bytes)");
    expect(advice.error).toContain("source edits must fit within this limit");
  });

  it("cuts off a multipart file before reading its final boundary", async () => {
    limit(256);
    const form = new FormData();
    form.append("mode", "file");
    form.append("file", new File(["x".repeat(4096)], "index.html"));
    const encoded = new Response(form);
    const input = delivery(new Uint8Array(await encoded.arrayBuffer()), { "content-type": encoded.headers.get("content-type")! });
    expect((await create(input.request)).status).toBe(413);
    input.assertStopped();
  });

  it("accepts multibyte text up to and including the last allowed byte", async () => {
    const bytes = json({ mode: "paste", html: "<h1>潮汐</h1>" });
    limit(bytes.length);
    const input = delivery(bytes);
    expect((await create(input.request)).status).toBe(200);
    expect(input.cancelled).not.toHaveBeenCalled();
  });

  it("rejects a page one byte past the limit even when its character count fits", async () => {
    const bytes = json({ mode: "paste", html: "<h1>潮汐</h1>" });
    limit(bytes.length - 1);
    expect((await create(delivery(bytes).request)).status).toBe(413);
  });

  it.each([
    { route: "edit", handler: edit, body: json({ content: largePage }) },
    { route: "versions", handler: replace, body: oversized },
  ])("stops an authenticated $route upload without moving the current version", async ({ route, handler, body }) => {
    const { site, version } = await createSite({ mode: "paste", html: "Low water" });
    limit(128);
    const input = delivery(body, { "x-edit-token": site.editToken }, [collection, site.slug, route].join("/"));
    const response = await handler(input.request, { params: Promise.resolve({ slug: site.slug }) });
    expect(response.status).toBe(413);
    input.assertStopped();
    expect((await getSite(site.id))?.currentVersionId).toBe(version.id);
  });
});
