import assert from "node:assert/strict";
import { it } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import { launchRoute } from "../src/shortcut-route.ts";
import { useFeed } from "../src/screens/feed.ts";
import { useReading } from "../src/screens/reading.ts";

for (const wake of ["already covered", "shortcut first", "activation first", "ordinary return", "late App Intent", "ordinary iPad return"]) {
  it("retries the feed and reader only when returning to them, " + wake, async () => {
    const root = createRoot(document.createElement("div")), was = Platform.OS;
    const apple = wake === "late App Intent" || wake === "ordinary iPad return";
    if (apple) Platform.OS = "ios";
    let lists = 0, pages = 0;
    function Before() {
      // A pending offline retry makes any unnecessary request observable immediately.
      useFeed<{ id: string }>(async () => { lists++; return { ok: false, reason: "offline" }; }, entry => entry.id);
      useReading(async () => { pages++; return { ok: false, reason: "unreachable" }; }, async () => false, undefined, async () => undefined);
      return null;
    }
    const visibility = (value: string) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      document.dispatchEvent(new window.Event("visibilitychange"));
    };
    const shortcut = () => launchRoute("a".repeat(32));
    try {
      await act(async () => root.render(<Before />));
      assert.deepEqual([lists, pages], [1, 1]);
      await act(async () => {
        if (wake === "already covered") window.dispatchEvent(new window.Event("leave"));
        visibility("hidden");
        if (wake === "shortcut first") shortcut();
        visibility("visible");
        if (wake === "activation first") shortcut();
        if (wake === "late App Intent") {
          // SpringBoard can deliver the intent well after the first foreground frame.
          await new Promise(done => setTimeout(done, 200));
          shortcut();
          window.dispatchEvent(new window.Event("leave"));
        }
        await new Promise(done => setTimeout(done, apple ? 600 : 40));
      });
      if (!wake.startsWith("ordinary")) {
        assert.deepEqual([lists, pages], [1, 1]);
        await act(async () => { window.dispatchEvent(new window.Event("back")); });
      }
      assert.deepEqual([lists, pages], [2, 2]);
    } finally {
      Platform.OS = was;
      await act(async () => root.unmount());
    }
  });
}
