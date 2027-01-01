import { readLink } from "@reslope/connections/browser-link";
import { expect, it } from "vitest";
import { mobileHandoff } from "../apps/web/src/mobile-handoff";

const server = "https://pages.example.test/team", page = server + "/s/plan";
const handoff = (url: string) => mobileHandoff(new URL(url), server, "plan", "maya");

it("only opens the reader's own artifact in the phone scheme", () => {
  for (const url of [page + "?t=secret", page + "?browser=1", page + "/edit", page + "?collection=key",
    server + "/c/list", server + "/v/key", server + "/s/other", "https://elsewhere.test/team/s/plan",
    "https://pages.example.test:8443/team/s/plan", "javascript:alert(1)", "https://pages.example.test/s/plan"]) {
    expect(handoff(url), url).toBeNull();
  }
  const target = new URL(handoff(page + "?version=v1&url=https://evil.test&account=eve#comment=t1")!);
  expect(readLink(target.href, "dev.reslope.app")).toEqual({ server, address: page + "?version=v1&thread=t1", account: "maya" });
  expect(target.protocol + target.pathname).toBe("dev.reslope.app:/open");
  expect(target.searchParams.get("url")).toBe(page + "?version=v1&thread=t1");
  expect(target.searchParams.get("account")).toBe("maya");
});
