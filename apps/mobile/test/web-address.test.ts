import assert from "node:assert/strict";
import { it } from "node:test";
import { artifactAt, stayInBrowser } from "../src/web-address.ts";

const root = "https://team.example.test", mounted = `${root}/team`, local = "http://192.0.2.7:3000";

it("the plain page of an artifact on the same server is for the reader, with a version or without", () => {
  for (const [server, address, slug, version] of [
    [root, `${root}/s/q3-review`, "q3-review"], [root, `${root}/s/q3_Review-2?version=ver_1-a`, "q3_Review-2", "ver_1-a"],
    [root, "HTTPS://TEAM.example.test:443/s/a", "a"], [mounted, `${mounted}/s/a`, "a"], [mounted, `${mounted}/s/a?version=v2`, "a", "v2"], [local, `${local}/s/a`, "a"],
  ] as const) assert.deepEqual(artifactAt(server, address), { slug, version }, address);
});

it("keeps an explicit browser visit out of the automatic handoff", () => {
  assert.equal(stayInBrowser(mounted + "/s/plan?version=v2#comment=t1"), mounted + "/s/plan?version=v2&browser=1#comment=t1");
});

it("everything else is for the browser", () => {
  for (const [server, ...addresses] of [
    [root,
      // Another server, port or scheme, and what only looks like this one.
      "https://other.example.test/s/a", `${root}.evil.test/s/a`, `${root}:8443/s/a`, "http://team.example.test/s/a", "https://team.example.test./s/a", "https://team.example.test@evil.test/s/a",
      "https://me:secret@team.example.test/s/a", "https://me@team.example.test/s/a", "/s/a", "//team.example.test/s/a", "javascript:alert(1)", "dev.reslope.app://s/a", "",
      // Other pages of it.
      root, `${root}/`, `${root}/s`, `${root}/s/`, `${root}/v/a`, `${root}/c/a`, `${root}/S/a`, `${root}/settings`, `${root}/team/s/a`, `${root}/api/preview/a~key/`, `${root}/s/../v/a`, `${root}//s/a`,
      // What the reader cannot follow there.
      `${root}/s/a/`, `${root}/s/a/page.html`, `${root}/s/a/comments?thread=t`, `${root}/s/a/edit`, `${root}/s/a#part`, `${root}/s/a#`, `${root}/s/a?`, `${root}/s/a?version=v1#part`,
      `${root}/s/a?comments=all`, `${root}/s/a?version=v1&thread=t`, `${root}/s/a?thread=t&version=v1`, `${root}/s/a?share=k`, `${root}/s/a?version=v1&share=k`, `${root}/s/a?version=v1&version=v2`, `${root}/s/a?Version=v1`, `${root}/s/a?version=`,
      // No such slug or version.
      `${root}/s/a%2fb`, `${root}/s/%61`, `${root}/s/a.b`, `${root}/s/ü`, `${root}/s/${"a".repeat(101)}`, `${root}/s/a?version=v%201`, `${root}/s/a?version=../v1`, `${root}/s/a?version=${"v".repeat(101)}`],
    [mounted, `${root}/s/a`, `${root}/teams/s/a`, `${root}/TEAM/s/a`, `${mounted}/../s/a`, `${mounted}/%2e%2e/s/a`, `${root}/other/s/a`],
    [local, "http://192.0.2.7/s/a", "https://192.0.2.7:3000/s/a"],
  ] as const) for (const address of addresses) assert.equal(artifactAt(server, address), undefined, address);
});
