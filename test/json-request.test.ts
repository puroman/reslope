import { afterEach, expect, it, vi } from "vitest";
import { createJsonRequest } from "../packages/ui/http";

afterEach(() => vi.unstubAllGlobals());
const answers = (body: BodyInit | null, status = 200) => vi.stubGlobal("fetch", async () => new Response(body, { status }));
const cut = () => new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode('{"enabled":')); }, pull(stream) { stream.error(new TypeError("terminated")); } });
const ask = () => createJsonRequest(path => path)("/api/v1/example");

it("does not take an answer that broke off, or that is not JSON, for an empty one", async () => {
  answers(cut());
  await expect(ask()).rejects.toThrow("terminated");
  answers("<h1>Sign in to the network</h1>");
  await expect(ask()).rejects.toThrow(SyntaxError);
});

it("accepts an answer without a body, and names a refusal in any case", async () => {
  answers(null, 204);
  expect(await ask()).toEqual({});
  answers('{"error":"Not yours"}', 403);
  await expect(ask()).rejects.toMatchObject({ message: "Not yours", status: 403 });
  answers(cut(), 502);
  await expect(ask()).rejects.toMatchObject({ message: "502", status: 502 });
});
