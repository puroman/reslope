import { expect, it, vi } from "vitest";
import { localPath, mountPath } from "@reslope/contracts/mount-path";
import { parseExpectedVersion, privateJson, readRequestBytes } from "@/lib/api-http";
import { cookie, publicAddress } from "@/lib/requests/address";
import { folderPaths } from "@/lib/requests/upload";

it("uses the configured public address without reading request headers", () => {
  const get = vi.fn(() => { throw new Error("unexpected header"); });
  expect(publicAddress({ get }, "invalid", "https://example.test/tools", "/tools")).toBe("https://example.test/tools");
  expect(get).not.toHaveBeenCalled();
});

it("ignores forwarded hosts and checks the first protocol only after validating Host", () => {
  const headers = new Headers({ host: "EXAMPLE.test:8081", "x-forwarded-host": "other.test", "x-forwarded-proto": "https, http" });
  expect(publicAddress(headers, undefined, "", "/docs")).toBe("https://example.test:8081/docs");
  headers.set("x-forwarded-proto", "ftp, https");
  expect(() => publicAddress(headers, undefined, "", "")).toThrow("Invalid public protocol");
  headers.set("host", "first.test, other.test");
  expect(publicAddress(headers, undefined, "", "")).toBeNull();
});

it("preserves empty cookie values and rejects duplicates even if one is empty", () => {
  expect(cookie("a=; b=1", "a")).toBe("");
  expect(cookie("a=; a=1", "a")).toBeNull();
  expect(cookie("a=%3D+a", "a")).toBe("=+a");
});

it("adds the mount only once and leaves a fragment on the mounted page", () => {
  const base = "/tools";
  for (const path of ["/tools", "/tools?q", "/tools#part", "/tools/nested", "//outside.test"]) {
    expect(mountPath(base, path)).toBe(path);
  }
  expect(localPath(base, "/tools#part")).toBe("/tools#part");
  expect(localPath(base, "/tools?q")).toBe("?q");
  expect(mountPath(base, "/toolshed")).toBe("/tools/toolshed");
});

it("uses supplied paths only when every uploaded file has one", () => {
  expect(folderPaths(["a", "b"], ["docs/a"])).toEqual(["a", "b"]);
  expect(folderPaths(["a"], ["docs/a"])).toEqual(["docs/a"]);
});

it("retires an oversized stream even if cancellation never finishes", async () => {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(3)); }, cancel });
  const input = new Request("https://example.test", { method: "POST", body, duplex: "half" } as RequestInit);
  await expect(readRequestBytes(input, 2)).rejects.toMatchObject({ statusCode: 413, message: "The request body exceeds 2 bytes" });
  expect(cancel).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
});

it("keeps version validation separate from private response caching", async () => {
  const { rejection } = parseExpectedVersion(new Request("https://example.test/?expected_version=ver_"));
  expect(rejection?.status).toBe(400);
  expect((await rejection?.json()).code).toBe("expected_version_not_an_id");
  expect(rejection?.headers.has("cache-control")).toBe(false);
  expect(privateJson({}).headers.get("cache-control")).toBe("private, no-store");
});
