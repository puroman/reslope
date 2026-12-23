import { describe, expect, it } from "vitest";
import { managementReason, managementReasonHeaders } from "@/lib/management-reason";

const origin = "https://example.com";

function read(headers: HeadersInit, url = origin) {
  return managementReason(new Request(url, { headers }));
}

function encoded(value: string) {
  return { "x-management-reason": value, "x-management-reason-encoding": "percent" };
}

describe("The reason attached to a management request", () => {
  it("carries a multiline Chinese note and emoji through HTTP headers", () => {
    const headers = new Headers(managementReasonHeaders("  支持导出\r\n工单确认 ✅  "));
    expect(read(headers)).toBe("支持导出 工单确认 ✅");
    expect(headers.get("x-management-reason")).toBe(encodeURIComponent("支持导出 工单确认 ✅"));
    expect(headers.get("x-management-reason-encoding")).toBe("percent");
  });

  it("reads an encoded reason on a site URL", () => {
    const headers = managementReasonHeaders("支持导出");
    expect(read(headers, "https://example.org/s/example")).toBe("支持导出");
  });

  it("escapes punctuation before the request leaves the client", () => {
    expect(managementReasonHeaders(" notes/a?x=1&y=2 ")).toEqual(encoded("notes%2Fa%3Fx%3D1%26y%3D2"));
  });

  it("keeps literal percent signs and spaces in an unmarked legacy header", () => {
    expect(read({ "x-management-reason": "100% done %20" })).toBe("100% done %20");
  });

  it("normalizes line endings sent by another client", () => {
    expect(read(encoded("a%0Db%0Ac%0D%0Ad"))).toBe("a b c d");
  });

  it("counts decoded characters, accepting exactly 500", () => {
    const reason = "中".repeat(500);
    expect(read(managementReasonHeaders(reason))).toBe(reason);
  });

  it("rejects the next character", () => {
    expect(read(managementReasonHeaders("中".repeat(501)))).toBeNull();
  });

  it("rejects a reason consisting only of a line break and spaces", () => {
    expect(read(managementReasonHeaders(" \r\n "))).toBeNull();
  });

  it.each(["%E0%A4", "%XX", "%00", ""])("rejects the marked value %j", value => {
    expect(read(encoded(value))).toBeNull();
  });

  it("returns null when the header is absent", () => {
    expect(read({})).toBeNull();
  });

  it("declines an encoding it does not understand", () => {
    expect(read({ "x-management-reason": "support", "x-management-reason-encoding": "unknown" })).toBeNull();
  });
});
