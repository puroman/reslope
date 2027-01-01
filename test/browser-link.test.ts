import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { URL as PhoneURL, URLSearchParams as PhoneParams } from "whatwg-url-minimum";
import { accountsFor, readLink } from "@reslope/connections/browser-link";
import { createConnections, memoryStores } from "@reslope/connections";

const page = "https://pages.example.test/s/plan";

/** "Open in the app" in the browser, for each app under its own scheme. Every site can make one. */
describe.each([["dev.reslope.desktop", undefined], ["dev.reslope.app", undefined], ["dev.reslope.app", "the phone's own URL"]])("a link from the browser to %s, with %s", (scheme, phone) => {
  // Hermes has no URL. Expo brings this one.
  beforeAll(() => { if (phone) { vi.stubGlobal("URL", PhoneURL); vi.stubGlobal("URLSearchParams", PhoneParams); } });
  afterAll(() => { vi.unstubAllGlobals(); });
  const link = (url: string, more: Record<string, string> = {}) => `${scheme}:/open?${new URLSearchParams({ url, ...more })}`;
  const read = (text: string) => readLink(text, scheme);

  it("names an artifact, its version and its discussion, and nothing else", () => {
    expect(read(link(`${page}?version=ver_1&thread=th-2&comments=all&share=secret&token=x#more=9`, { account: "maya", more: "x" })))
      .toEqual({ server: "https://pages.example.test", address: `${page}?version=ver_1&comments=all&thread=th-2`, account: "maya" });
    if (scheme === "dev.reslope.desktop") expect(read(link("http://192.168.0.7:4310/tools/reslope/s/plan/"))).toEqual({ server: "http://192.168.0.7:4310/tools/reslope", address: "http://192.168.0.7:4310/tools/reslope/s/plan" });
    expect(read(link(`${page}?thread=th-1#comment=th-2`))!.address).toBe(`${page}?thread=th-2`);
    const markup = encodeURIComponent('"><script>');
    for (const more of [`#comment=${markup}`, `?version=${markup}`, `?thread=${markup}`]) expect(read(link(page + more))!.address, more).toBe(page);
    expect(read(link(page, { account: "x".repeat(201) }))!.account).toBeUndefined();
    // Another host is another server, however it begins.
    expect(read(link("https://pages.example.test.evil.example.test/s/plan"))!.server).toBe("https://pages.example.test.evil.example.test");
  });

  it("is refused if it is not such a link", () => {
    for (const text of ["", "x", `${scheme}:`, `${scheme}:/`, `${scheme}:/open`, `${scheme}:/open?url=`, `${scheme}.evil:/open?url=${page}`, `reslope:/open?url=${page}`, `https:/open?url=${page}`, `${scheme}:/remove?url=${page}`, `${scheme}:/open/x?url=${page}`,
      `${scheme}://open?url=${page}`, `${scheme}://host/open?url=${page}`, `${scheme}:/signed-in?code=1&url=${page}`, `${link(page)}&x=${"x".repeat(2000)}`]) expect(read(text), text).toBeNull();
  });

  it("is refused if it leads to anything but an artifact", () => {
    for (const address of ["", "/s/plan", "//pages.example.test/s/plan", "file:///s/plan", "javascript:alert(1)//s/plan", "data:text/html,/s/plan", "reslope-ui://files/s/plan", `${scheme}:/s/plan`,
      "https://maya:secret@pages.example.test/s/plan", "https://maya@pages.example.test/s/plan", "https://pages.example.test@evil.example.test:x/s/plan",
      "https://pages.example.test/", "https://pages.example.test/v/secret", "https://pages.example.test/c/list", "https://pages.example.test/s/", "https://pages.example.test/s/plan/edit", "https://pages.example.test/s/..", "https://pages.example.test/s/%2e%2e",
      "https://pages.example.test/s/a%2Fb", `https://pages.example.test/s/${"a".repeat(101)}`, "https://pages.example.test/api/v1/s/plan/../../auth/logout", "http://localhost:4310/s/plan", "http://LOCALHOST./s/plan", "http://main.reslope.localhost:4310/s/plan"]) {
      expect(read(link(address)), address).toBeNull();
    }
  });
});

it("is for one app only, and there is no scheme without a name", () => {
  const text = `dev.reslope.desktop:/open?url=${page}`;
  expect(readLink(text, "dev.reslope.app")).toBeNull();
  // @ts-expect-error -- Each app names its own.
  expect(readLink(text)).toBeNull();
});

it("chooses only among the accounts of exactly this server", async () => {
  const list = createConnections(memoryStores()), base = "https://pages.example.test/team";
  const maya = await list.add({ baseUrl: base, account: { subject: "maya" } }), leo = await list.add({ baseUrl: base, account: { subject: "leo" } });
  for (const baseUrl of ["https://pages.example.test", "https://pages.example.test:8443/team", "http://pages.example.test/team"]) await list.add({ baseUrl, allowInsecureHttp: true, account: { subject: "eve" } });
  const all = await list.list(), found = (server: string, account?: string) => accountsFor({ server, address: "", account }, all).map(({ id }) => id);
  expect(found(base)).toEqual([maya.id, leo.id]);
  expect(found(base, "leo")).toEqual([leo.id]);
  // A name that is not there chooses nobody, also one of another server.
  expect(found(base, "eve")).toEqual([maya.id, leo.id]);
  for (const server of [`${base}s`, "https://other.example.test/team", "https://pages.example.test/TEAM"]) expect(found(server, "maya"), server).toEqual([]);
});

it("only hands off HTTPS artifacts without edit credentials on mobile", () => {
  const read = (url: string) => readLink("dev.reslope.app:/open?" + new URLSearchParams({ url }), "dev.reslope.app");
  for (const url of [page.replace("https:", "http:"), page + "?t=secret", page + "?collection=secret", page + "?browser=1", page + "#edit=secret", page + "?editToken=secret",
    "https://pages.example.test/v/key/s/plan", "https://pages.example.test/c/key/s/plan", "https://pages.example.test/s/x/../plan"]) {
    expect(read(url), url).toBeNull();
  }
  expect(read(page + "?thread=t1&message=m1&next=https://other.test")?.address).toBe(page + "?thread=t1&message=m1");
});
