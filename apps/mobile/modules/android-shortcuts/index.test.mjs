import { afterEach, expect, mock, test } from "bun:test";

let bridge;
mock.module("expo", () => ({
  requireOptionalNativeModule: name => name === "ReslopeAndroidShortcuts" ? bridge : null,
}));
const { supported, request, disable } = await import("./index.ts");
const key = "0123456789abcdef0123456789abcdef";
const icon = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

afterEach(() => { bridge = null; });

test("a build without the native module can still load the app", async () => {
  expect(supported()).toBe(false);
  expect(await request(key, "Reslope", icon)).toBe("unsupported");
  expect(await disable(key)).toBe(false);
});

test("the launcher can change and removal still works after it stops supporting requests", async () => {
  let available = true;
  bridge = {
    supported: () => available,
    request: mock(async () => available ? "requested" : "unsupported"),
    disable: mock(async () => true),
  };
  expect(supported()).toBe(true);
  expect(await request(key, "🌱 План / 1", icon)).toBe("requested");
  expect(bridge.request.mock.calls).toEqual([[key, "🌱 План / 1", icon]]);
  available = false;
  expect(supported()).toBe(false);
  expect(await request(key, "Reslope", icon)).toBe("unsupported");
  expect(await disable(key)).toBe(true);
  expect(bridge.disable.mock.calls).toEqual([[key]]);
});

test("a failure or an unexpected native reply never claims placement", async () => {
  const fail = () => { throw new Error("Activity gone"); };
  bridge = { supported: fail, request: fail, disable: fail };
  expect(supported()).toBe(false);
  expect(await request(key, "Reslope", icon)).toBe("failed");
  expect(await disable(key)).toBe(false);
  bridge.request = async () => "created";
  expect(await request(key, "Reslope", icon)).toBe("failed");
});

test("reject invalid keys and excessive data before crossing the bridge", async () => {
  bridge = { request: mock(async () => "requested"), disable: mock(async () => true) };
  for (const wrong of [key.slice(1), key.toUpperCase(), key + "/", key + "\n", "https://example.test/"]) {
    expect(await request(wrong, "Reslope", icon)).toBe("failed");
    expect(await disable(wrong)).toBe(false);
  }
  expect(await request(key, "Reslope", "A".repeat(1_398_105))).toBe("failed");
  expect(await request(key, "a".repeat(129), icon)).toBe("failed");
  expect(bridge.request).not.toHaveBeenCalled();
  expect(bridge.disable).not.toHaveBeenCalled();
});
