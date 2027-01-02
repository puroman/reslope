import { afterEach, expect, it, vi } from "vitest";
import * as brand from "@reslope/contracts/brand-card";
import * as palette from "@reslope/contracts/look";
import { listenerConfig } from "../apps/api/src/runtime-config";
import { readInstance } from "@/lib/application/instance";
import { standaloneErrorPage } from "@/lib/standalone-page";

const { builtInLook } = brand;
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const mark = "M2 4h20L12 22Z";
const setLook = () => {
  vi.stubEnv("RESLOPE_INSTANCE_COLOR", "#123456");
  vi.stubEnv("RESLOPE_INSTANCE_THEME", "warm");
  vi.stubEnv("RESLOPE_INSTANCE_MARK", mark);
};

it.each([
  ["COLOR", "#abc", "#rrggbb"],
  ["COLOR", "red;}", "#rrggbb"],
  ["THEME", "dark", "neutral"],
  ["THEME", "__proto__", "neutral"],
  ["MARK", "M1,2 L3", "SVG path"],
  ["MARK", "<svg/>", "SVG path"],
])("refuses unusable %s at startup (%s)", (key, value, reason) => {
  const variable = "RESLOPE_INSTANCE_" + key;
  vi.stubEnv(variable, value);
  expect(listenerConfig).toThrow(new RegExp(variable + ".*" + reason));
});

it("reports the exact contrast failure before listening", () => {
  setLook();
  vi.stubEnv("RESLOPE_INSTANCE_COLOR", "#abcdef");
  const failure = "Web light ring on card: 1.00:1 (requires 3:1)";
  vi.spyOn(palette, "generate").mockReturnValueOnce({ ...palette.generate(), contrastFailures: [failure] });
  expect(listenerConfig).toThrow("RESLOPE_INSTANCE_COLOR / RESLOPE_INSTANCE_THEME: " + failure);
});

it("publishes only differences and applies them to standalone errors", async () => {
  vi.stubEnv("RESLOPE_INSTANCE_COLOR", "#76DED3");
  vi.stubEnv("RESLOPE_INSTANCE_THEME", "neutral");
  const defaults = await readInstance().json();
  for (const key of ["color", "theme", "mark"]) expect(defaults).not.toHaveProperty(key);
  setLook();
  expect(await readInstance().json()).toEqual({ ...defaults, color: "#123456", theme: "warm", mark });
  const html = standaloneErrorPage({ title: "Error", heading: "Error", message: "", actions: [] });
  expect(html).toContain(palette.instanceStyles({ color: "#123456", theme: "warm" }));
  expect(html).toContain('rel="icon"');
});

it("sends the sign of a build that has its own, and lets a setting win", async () => {
  expect(builtInLook()).toEqual({});
  vi.spyOn(brand, "builtInLook").mockReturnValue(builtInLook(mark));
  expect(await readInstance().json()).toMatchObject({ color: brand.SITE_COLOR, theme: brand.SITE_THEME, mark });
  vi.stubEnv("RESLOPE_INSTANCE_MARK", "M1 1h22v22Z");
  expect(await readInstance().json()).toMatchObject({ mark: "M1 1h22v22Z" });
});

it("uses the server colors for generated cards while preserving an author's accent", async () => {
  const { renderCardHtml } = await import("@/lib/site-preview");
  setLook();
  const html = renderCardHtml({ headline: "Report" });
  expect(html).toContain(palette.instanceStyles({ color: "#123456", theme: "warm" }));
  expect(html).toContain("solid var(--ring)");
  expect(renderCardHtml({ headline: "Report", accent: "#abcdef" })).toContain("solid #abcdef");
});
