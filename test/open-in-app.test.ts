import { expect, it } from "vitest";
import { appLink, mayHaveApp } from "../apps/web/src/open-in-app";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15";
it.each([
  [true, "a Mac", mac, 0],
  [false, "an iPad, which calls itself a Mac", mac, 5],
  [false, "an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1", 5],
  [true, "Linux with Chrome", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36", 0],
  [true, "Linux with Firefox and a touch screen", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0", 10],
  [false, "Android", "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36", 5],
  [false, "a Chromebook", "Mozilla/5.0 (X11; CrOS x86_64 16000.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36", 0],
  [false, "Windows, which has no app yet", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36", 0],
])("offers the app: %s for %s", (offers, _, userAgent, maxTouchPoints) => {
  expect(mayHaveApp({ userAgent, maxTouchPoints })).toBe(offers);
});

it("gives the app the artifact, the open version and comment, and the account, and nothing else of the address", () => {
  const link = new URL(appLink("https://acme.test/tools/s/plan-1", { search: "?thread=t1&comments=open&t=secret&share=s1&tab=2&version=old", hash: "" }, "v2", "person 1"));
  expect([link.protocol, link.host, link.pathname, [...link.searchParams.keys()]]).toEqual(["dev.reslope.desktop:", "", "/open", ["url", "account"]]);
  expect(link.searchParams.get("account")).toBe("person 1");
  expect(link.searchParams.get("url")).toBe("https://acme.test/tools/s/plan-1?version=v2&comments=open&thread=t1");
  expect(new URL(appLink("https://acme.test/s/plan-1", { search: "", hash: "" }, undefined, "p")).searchParams.get("url")).toBe("https://acme.test/s/plan-1");
  // The page names an open discussion after the "#".
  expect(new URL(appLink("https://acme.test/s/plan-1", { search: "", hash: "#comment=t2" }, undefined, "p")).searchParams.get("url")).toBe("https://acme.test/s/plan-1?thread=t2");
});
