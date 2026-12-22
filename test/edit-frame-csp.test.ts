import { expect, it, vi } from "vitest";
// @ts-expect-error The installed jsdom package has no declarations.
import { JSDOM } from "jsdom";
import { EDITOR_MARK } from "@/lib/editor-bootstrap";
import { withConnectSrcMeta } from "@/lib/preview";
import { frame, upload } from "./frame-fixture";

const shell = "<html><head><title>Notes</title></head><body><p>Route</p></body></html>";
const policy = (sources: string) => `<meta http-equiv="Content-Security-Policy" content="connect-src ${sources}">`;

it.each([
  "\u00a0<html><head></head><p>Bay</p>",
  "<html\u00a0a><head></head><p>Bay</p>",
  "\uFEFF\uFEFF<html><head></head>",
])("parses the policy in the head even with a non-space delimiter in %j", source => {
  const decoded = withConnectSrcMeta(source, ["'self'"]).replace(/^\uFEFF/, "");
  const { window } = new JSDOM(decoded);
  try {
    expect(window.document.querySelector("meta")?.parentElement?.tagName).toBe("HEAD");
  } finally { window.close(); }
});

it("preserves a leading byte order mark before the document", () => {
  const marked = withConnectSrcMeta("\uFEFF" + shell, ["'self'"]);
  expect(marked).toBe("\uFEFF" + withConnectSrcMeta(shell, ["'self'"]));
});

it.for([[], ["", "   "]])("leaves the page byte-identical for %j", sources => {
  expect(withConnectSrcMeta(shell, sources)).toBe(shell);
});

it("puts the directive before a fragment without a head", () => {
  const source = "<p>Ferry</p>";
  expect(withConnectSrcMeta(source, ["'self'"])).toBe(policy("'self'") + source);
});

it.each([
  { sources: ["https://api.example.test", "wss://events.example.test"], allowed: "https://api.example.test wss://events.example.test" },
  { sources: ["https://api.example.test"], allowed: "https://api.example.test" },
  { sources: ["https://api.example.test", 'x"><script>alert(1)</script>'], allowed: "https://api.example.test" },
  { sources: ['bad"source', "<bad>"], allowed: "'none'" },
])("adds only the permitted destinations from $sources", ({ sources, allowed }) => {
  const html = withConnectSrcMeta(shell, sources);
  expect(html).toBe(shell.replace("<head>", "<head>" + policy(allowed)));
  expect(html).not.toMatch(/default-src|script-src|alert\(1\)|<script>alert/);
});

it("serves the configured policy before the editor script", async () => {
  vi.stubEnv("RESLOPE_CSP_CONNECT_SRC", "https://map.example.test, https://log.example.test");
  const { slug, editToken } = await upload(shell);
  const response = await frame(slug, editToken);
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain(policy("https://map.example.test https://log.example.test"));
  expect(html).toContain(EDITOR_MARK);
  expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf(EDITOR_MARK));
});

it("omits the policy element by default", async () => {
  const { slug, editToken } = await upload(shell);
  const response = await frame(slug, editToken);
  expect(response.status).toBe(200);
  expect(await response.text()).not.toContain("http-equiv");
});
