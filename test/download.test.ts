import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadFile, downloadSite } from "@reslope/ui/reader/download";

function browser(href = "https://example.com/s/test") {
  const node = {
    download: "", href: "", click: vi.fn(), remove: vi.fn(), setAttribute: vi.fn(),
    src: "", hidden: false, referrerPolicy: "", onload: undefined as (() => void) | undefined,
  };
  const create = vi.fn(() => node);
  const append = vi.fn();
  const later = vi.fn<(run: () => void, delay: number) => void>();
  vi.stubGlobal("window", { location: { href, origin: new URL(href).origin }, setTimeout: later });
  vi.stubGlobal("document", { createElement: create, body: { append } });
  const save = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file");
  return { node, create, append, later, save };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Saving bytes from the application", () => {
  it("sends the selected version, then saves the named archive", async () => {
    const { node, save, append, later } = browser();
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const reply = new Response(new Uint8Array([80, 75]), {
      headers: { "content-disposition": "attachment; filename*=UTF-8''saved%20version.zip" },
    });
    const request = vi.fn().mockResolvedValue(reply);
    await downloadSite(request, "example", "old-version");
    expect(request).toHaveBeenCalledWith("/api/v1/artifacts/example/download?version=old-version&delivery=direct", { cache: "no-store" });
    const blob = save.mock.calls[0][0] as Blob;
    expect(blob.size).toBe(2);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([80, 75]));
    expect(node.download).toBe("saved version.zip");
    expect(append).toHaveBeenCalledWith(node);
    expect(node.click).toHaveBeenCalledOnce();
    expect(node.remove).toHaveBeenCalledOnce();
    expect(later).toHaveBeenCalledWith(expect.any(Function), 60_000);
    expect(revoke).not.toHaveBeenCalled();
    later.mock.calls[0][0]();
    expect(revoke).toHaveBeenCalledWith("blob:file");
  });

  it("asks for one file with the version and the link on screen, and keeps its name", async () => {
    const { node } = browser(), request = vi.fn<typeof fetch>(async () => new Response("1,2")), open = { slug: "a", versionId: "v1" };
    await downloadFile(request, open, "data/a&b.csv");
    expect(request).toHaveBeenLastCalledWith("/api/v1/artifacts/a/download?version=v1&file=data%2Fa%26b.csv&delivery=direct", { cache: "no-store" });
    expect(node.download).toBe("a&b.csv");
    await downloadFile(request, { ...open, shareToken: "link" }, "b.csv");
    expect(request.mock.lastCall![1]).toEqual({ cache: "no-store", headers: { "x-artifact-share": "link" } });
  });

  it("asks for the current version and supplies a missing filename", async () => {
    const { node } = browser();
    const request = vi.fn().mockResolvedValue(new Response("zip"));
    await downloadSite(request, "test", undefined);
    expect(request.mock.calls[0][0]).toBe("/api/v1/artifacts/test/download?delivery=direct");
    expect(node.download).toBe("test.zip");
  });

  it("falls back to the slug if the suggested filename cannot be decoded", async () => {
    const { node } = browser();
    const headers = { "content-disposition": "attachment; filename*=UTF-8''bad%zz" };
    await downloadSite(async () => new Response("zip", { headers }), "notes", undefined);
    expect(node.download).toBe("notes.zip");
  });

  it.each([
    [403, JSON.stringify({ error: "No export permission" }), "No export permission"],
    [502, JSON.stringify({ error: "Request failed" }), ""],
  ] as const)("passes on a refusal, but not the words of a broken server, for HTTP %i without saving the response", async (status, body, message) => {
    const { node, save } = browser();
    const request = async () => new Response(body, { status });
    await expect(downloadSite(request, "test", undefined)).rejects.toThrow(new Error(message));
    expect(node.click).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("does not save a file if the request itself fails", async () => {
    const { create } = browser();
    const offline = async () => { throw new Error("Offline"); };
    await expect(downloadSite(offline, "test", undefined)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("Letting the browser handle a storage URL", () => {
  it.each([
    "javascript:alert(1)", "https://user:secret@bucket.example/file", "not an address", undefined,
  ])("refuses %j before creating a frame", async url => {
    const { create } = browser();
    await expect(downloadSite(async () => Response.json({ url }), "test", undefined)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });

  it("makes one request and treats a frame load as an error page", async () => {
    const { node, create, append, later, save } = browser("https://app.example/");
    const url = "https://bucket.example/original?signature=test";
    const request = vi.fn().mockResolvedValue(Response.json({ url, expiresIn: 300 }));
    vi.stubGlobal("fetch", request);
    const failed = vi.fn();
    await downloadSite(request, "test", "v1", failed);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe("/api/v1/artifacts/test/download?version=v1&delivery=direct");
    expect(create).toHaveBeenCalledWith("iframe");
    expect(node).toMatchObject({ hidden: true, src: url, referrerPolicy: "no-referrer" });
    expect(node.setAttribute).toHaveBeenCalledWith("sandbox", "allow-downloads");
    expect(node.setAttribute).toHaveBeenCalledWith("aria-hidden", "true");
    expect(append).toHaveBeenCalledWith(node);
    expect(later).toHaveBeenCalledWith(expect.any(Function), 300_000);
    expect(save).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    node.onload!();
    expect(failed).toHaveBeenCalledOnce();
    expect(node.remove).toHaveBeenCalledOnce();
  });
});
