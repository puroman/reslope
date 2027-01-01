import { afterEach, expect, it, vi } from "vitest";
import { alertAccess, enableBackground, showBackground } from "../apps/web/src/app-alert-browser";

const mount = (path: string) => "/base" + path;
afterEach(() => { vi.unstubAllGlobals(); });

it("checks the expected account and version again before delivery and refuses stale or anonymous answers", async () => {
  const request = vi.fn(async () => Response.json({ alerts: "granted" }, { headers: { "reslope-account": "person" } }));
  vi.stubGlobal("fetch", request);
  const check = () => alertAccess(mount, "app", "person", "v1");
  expect(await check()).toBe(true);
  expect(request).toHaveBeenCalledWith("/base/api/v1/artifacts/app/data/runtime?version_id=v1", expect.objectContaining({
    credentials: "same-origin", headers: expect.objectContaining({ "Reslope-Account": "person" }), body: '{"action":"permissions"}',
  }));
  request.mockResolvedValueOnce(Response.json({ alerts: "granted" }));
  expect(await check()).toBe(false);
  request.mockResolvedValueOnce(Response.json({}, { headers: { "reslope-account": "person" } }));
  expect(await check()).toBe(false);
  request.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect(await check()).toBe(false);
});

it("uses the mounted shortcut worker without asking for permission at delivery", async () => {
  const showNotification = vi.fn(), register = vi.fn(async () => ({}));
  const getRegistration = vi.fn(async () => ({ active: true, showNotification }));
  const requestPermission = vi.fn(async () => "granted");
  vi.stubGlobal("navigator", { serviceWorker: { register, getRegistration } });
  vi.stubGlobal("Notification", { requestPermission, permission: "granted" });
  expect(await enableBackground(mount)).toBe(true);
  expect(register).toHaveBeenCalledWith("/base/launch/offline.js", { scope: "/base/launch/" });
  expect(await showBackground(mount, "Rest timer finished")).toBe(true);
  expect(getRegistration).toHaveBeenCalledWith("/base/launch/");
  expect(showNotification).toHaveBeenCalledWith("Reslope", { body: "Rest timer finished" });
  expect(requestPermission).toHaveBeenCalledOnce();
  vi.stubGlobal("Notification", { requestPermission, permission: "denied" });
  expect(await showBackground(mount, "App reminder")).toBe(false);
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(showNotification).toHaveBeenCalledOnce();
});
