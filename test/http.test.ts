import { expect, it } from "vitest";
import { forwardedProto, isSecureRequest, readCookie } from "@/lib/http";

it.each([
  ["https://x/", undefined, true],
  ["https://x/", "http", true],
  ["http://x/", undefined, false],
  ["http://x/", "http", false],
  ["http://x/", "https", true],
  ["http://x/", "https, http", true],
  ["http://x/", "http, https", false],
  ["http://x/", " https ,http", true],
] as const)("secure transport for %s with forwarded protocol %j is %s", (url, proto, secure) => {
  const headers = proto === undefined ? undefined : { "x-forwarded-proto": proto };
  expect(isSecureRequest(new Request(url, { headers }))).toBe(secure);
});

it.each([
  [undefined, ""],
  ["https", "https"],
  [" http , https", "http"],
])("reads the first forwarded protocol from %j", (value, first) => {
  const headers = new Headers();
  if (value !== undefined) headers.set("x-forwarded-proto", value);
  expect(forwardedProto(headers)).toBe(first);
});

it("only needs a header lookup to read a forwarded protocol", () => {
  expect(forwardedProto({ get: name => name === "x-forwarded-proto" ? "https" : null })).toBe("https");
});

it.each([
  [undefined, null],
  ["b=2", null],
  ["ab=2", null],
  ["ab=2; a=1", "1"],
  ["b=2;  a=1 ; c=3", "1"],
  ["a=1; a=2", null],
  ["a=1; b=0; a=1", null],
  [`a=${encodeURIComponent("x/y z=1")}`, "x/y z=1"],
  ["a=", ""],
])("reads cookie a from %j as %j", (cookie, expected) => {
  const headers = cookie === undefined ? undefined : { cookie };
  expect(readCookie(new Request("http://x/", { headers }), "a")).toBe(expected);
});

it("ignores an invalid escape without losing its neighbour", () => {
  const request = new Request("https://x/", { headers: { cookie: "s=%E0%A4%A; other=1" } });
  expect(readCookie(request, "s")).toBeNull();
  expect(readCookie(request, "other")).toBe("1");
});
