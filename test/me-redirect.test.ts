import { expect, it } from "vitest";
import { meRedirectTarget } from "@reslope/ui/me-redirect";

const target = (query: string) => meRedirectTarget(new URLSearchParams(query));

it("sends the old list tabs to the matching feed scope", () => {
  expect(target("")).toBe("/?scope=owned");
  expect(target("tab=owned")).toBe("/?scope=owned");
  expect(target("tab=collab")).toBe("/?scope=collab");
  expect(target("tab=recent")).toBe("/?scope=recent");
  expect(target("tab=unknown")).toBe("/?scope=owned");
});

it("carries the directory filters, the view and the update intent", () => {
  expect(target("tab=owned&folder=f1&sort=title&q=report&kind=document&view=list&intent=update&lang=en"))
    .toBe("/?scope=owned&folder=f1&sort=title&q=report&kind=document&view=list&intent=update&lang=en");
  expect(target("intent=update")).toBe("/?scope=owned&intent=update");
  expect(target("tab=collab&q=a%26b")).toBe("/?scope=collab&q=a%26b");
  expect(target("tab=owned&next=https://evil.example")).toBe("/?scope=owned");
});

it("sends the account tools to /account", () => {
  for (const tab of ["uploads", "tokens", "connections"]) expect(target(`tab=${tab}&folder=x`)).toBe(`/account?tab=${tab}`);
  expect(target("tab=tokens&lang=zh-CN")).toBe("/account?tab=tokens&lang=zh-CN");
});
