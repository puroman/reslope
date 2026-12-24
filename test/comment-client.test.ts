import { afterEach, describe, expect, it, vi } from "vitest";
import { commentHeaders, commentMutationEndpoint, commentRequest, CommentRequestError } from "@reslope/ui/comments/comment-client";

afterEach(() => vi.unstubAllGlobals());

const root = "/api/v1/artifacts/example/comments";
describe("A request made by the reader", () => {
  it("puts a selected link in a private header for this request only", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const url = "/api/v1/artifacts/site/comments?versionId=v1";
    expect(await commentRequest(url, "secret")).toEqual({ ok: true });
    const [destination, options] = fetch.mock.calls[0];
    expect(destination).toBe(url);
    expect(options?.cache).toBe("no-store");
    expect(new Headers(options?.headers).get("x-artifact-share")).toBe("secret");
    expect(commentHeaders().has("x-artifact-share")).toBe(false);
  });

  it.each([
    ["private internal detail", 409, undefined, undefined, true],
    ["Wording can change", 409, "image_unavailable", "image_unavailable", false],
    ["internal private detail", 409, undefined, undefined, false],
    ["unknown reason", 403, "private", undefined, true],
  ] as const)("keeps %s out of the error message", async (error, status, code, reason, json) => {
    const body = { error, code };
    vi.stubGlobal("fetch", async () => json ? Response.json(body, { status }) : new Response(JSON.stringify(body), { status }));
    const failed = commentRequest("/comments");
    await expect(failed).rejects.toBeInstanceOf(CommentRequestError);
    await expect(failed).rejects.toMatchObject({ status, reason, message: `Comment request failed (${status})` });
  });

  it("pairs start and end even for an unreadable failure response", async () => {
    const host = new EventTarget(), phases: unknown[] = [];
    host.addEventListener("reslope:comment-mutation", event => phases.push((event as CustomEvent).detail));
    vi.stubGlobal("window", host);
    vi.stubGlobal("fetch", async () => new Response("unavailable", { status: 503 }));
    await expect(commentRequest(root, undefined, { method: "POST" })).rejects.toMatchObject({ status: 503 });
    expect(phases).toEqual([{ endpoint: root, phase: "start" }, { endpoint: root, phase: "end" }]);
  });
});

describe("Changes that refresh the discussion", () => {
  it.each(["", "/thread/messages", "/thread/messages/message", "/thread/messages/message/reactions", "/thread/status", "/thread/result"])(
    "maps a saved POST %s to its list", suffix => {
      expect(commentMutationEndpoint(root + suffix, "POST")).toBe(root);
      expect(commentMutationEndpoint(root + suffix + "?mode=reader", "POST")).toBe(root);
    });
  it.each(["/attachments", "/attachments/image", "/unread", "/options"])("ignores a DELETE at %s", suffix => {
    expect(commentMutationEndpoint(root + suffix, "DELETE")).toBeNull();
  });
  it.each(["GET", "head"])("ignores a %s of the reply list", method => {
    expect(commentMutationEndpoint(root + "/thread/messages", method)).toBeNull();
  });
});
