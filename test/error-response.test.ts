import { z } from "zod";
import { expect, it, vi } from "vitest";
import { errorResponse, PayloadTooLargeError } from "@/lib/api-http";
import { AuthError, EditForbiddenError } from "@/lib/auth";
import { BadRequestError } from "@/lib/errors";
import { overflow } from "@/lib/requests/limits";

it.each([
  [400, new BadRequestError("The upload is empty")],
  [401, new AuthError()],
  [403, new EditForbiddenError()],
  [413, new PayloadTooLargeError()],
] as const)("returns the public message for status %i", async (status, error) => {
  const response = errorResponse(error);
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: error.message });
});

it("names the limit that applied, and advises an upload only where uploads are taken", async () => {
  expect(await errorResponse(overflow(4096, 1048576)).json()).toEqual({ error: "The request body exceeds 4096 bytes", limitBytes: 4096 });
  expect(await errorResponse(overflow(1048576, 1048576)).json()).toMatchObject({ code: "inline_upload_too_large", recovery: "upload_files" });
});

it("returns the validation issues with a 400", async () => {
  const result = z.object({ mode: z.literal("paste") }).safeParse({ mode: "nope" });
  if (result.success) throw new Error("expected invalid mode");
  const response = errorResponse(result.error);
  expect(response.status).toBe(400);
  const body = await response.json();
  expect(body.error).toBe("invalid request body");
  expect(Array.isArray(body.issues)).toBe(true);
  expect(body.issues).toEqual(result.error.issues);
});

it("reports a JSON syntax error as a bad body", async () => {
  const syntax = await new Response("{not json").json().catch(error => error);
  expect(syntax).toBeInstanceOf(SyntaxError);
  const response = errorResponse(syntax);
  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatch(/^invalid request body: /);
});

it.each([
  ["connection failure", new Error("connect ECONNREFUSED 10.0.0.7:5432 (secret-host)")],
  ["filesystem failure", Object.assign(new Error("ENOSPC: no space left on device, write '/data/sites/x'"), {
    syscall: "write", code: "ENOSPC",
  })],
  ["thrown string", "a string somebody threw"],
] as const)("logs a %s and exposes only the generic 500", async (_, cause) => {
  const message = String(cause);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = errorResponse(cause);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal error" });
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][1])).toBe(message);
  } finally {
    log.mockRestore();
  }
});
