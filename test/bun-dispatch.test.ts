import { expect, it, vi } from "vitest";
import { afterResponse, drainAfterResponseWork } from "@/lib/deferred-work";
import { dispatch } from "../apps/api/src/http/bun";

it.each(["read", "cancel", "abort"])("drains scheduled work once on response %s", async mode => {
  const controller = new AbortController();
  const request = new Request("http://localhost", { signal: controller.signal });
  const work = vi.fn(async () => {});
  const response = await dispatch(request, () => {
    afterResponse(work);
    return new Response("payload", { status: 201, headers: { "x-check": "yes" } });
  });
  expect(response.status).toBe(201);
  expect(response.headers.get("x-check")).toBe("yes");
  expect(work).not.toHaveBeenCalled();
  if (mode === "read") expect(await response.text()).toBe("payload");
  if (mode === "cancel") await response.body!.cancel();
  if (mode === "abort") controller.abort();
  await drainAfterResponseWork();
  expect(work).toHaveBeenCalledTimes(1);
});

it("leaves responses without deferred work untouched", async () => {
  const response = new Response("payload");
  expect(await dispatch(new Request("http://localhost"), () => response)).toBe(response);
});
