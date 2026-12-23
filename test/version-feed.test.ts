import { afterEach, expect, it, vi } from "vitest";
import { followVersions, type NewVersion } from "@reslope/ui/reader/version-feed";

afterEach(() => vi.unstubAllGlobals());

it("reports a real change once, and nothing for the version on screen or junk", () => {
  let stream = new EventTarget();
  class Source extends EventTarget { constructor() { super(); stream = this; } close() {} }
  vi.stubGlobal("EventSource", Source);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  const reported: NewVersion[] = [];
  const latest = vi.fn();
  const stop = followVersions({ stream: "/events", latest, shown: "ver_a", report: version => reported.push(version) });
  const say = (data: string) => stream.dispatchEvent(new MessageEvent("version", { data }));
  for (const id of ["ver_a", "", 42, null, undefined]) say(JSON.stringify({ versionId: id }));
  say("not json");
  expect(reported).toEqual([]);
  say('{"versionId":"ver_b","versionNumber":2}');
  say('{"versionId":"ver_b","versionNumber":2}');
  say('{"versionId":"ver_c"}');
  expect(reported).toEqual([{ id: "ver_b", number: 2 }, { id: "ver_c", number: undefined }]);
  expect(latest).not.toHaveBeenCalled();
  stop();
});
