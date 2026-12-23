import { afterEach, expect, it, vi } from "vitest";
import { ARTIFACT_REFRESH_EVENT, requestArtifactRefresh } from "@reslope/ui/reader/artifact-refresh";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["background revision", "next-version", true, true],
  ["manual retry", undefined, false, true],
  ["draft blocks retry", undefined, false, false],
  ["draft blocks revision", "newer", true, false],
] as const)("%s reports the listener's decision", (_, versionId, automatic, accepted) => {
  const reader = new EventTarget();
  vi.stubGlobal("window", reader);
  const receive = vi.fn((event: Event) => {
    if (!accepted) event.preventDefault();
    return (event as CustomEvent).detail;
  });
  reader.addEventListener(ARTIFACT_REFRESH_EVENT, receive);
  const applied = automatic ? requestArtifactRefresh(versionId, true) : requestArtifactRefresh();
  expect(receive).toHaveBeenCalledOnce();
  expect(receive).toHaveReturnedWith({ automatic, versionId });
  expect(applied).toBe(accepted);
});
