import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { checkPreviewLayout, pdfTitle } from "@/lib/preview-layout";

let server: Server;
let title = "layout:[]";
let status = 200;
let received: { path: string; html: string; wait: string; width: string }[] = [];
const hexTitle = (text: string) => `<FEFF${[...text].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")).join("")}>`;
beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await new Response(req as unknown as ReadableStream, { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
    received.push({ path: req.url ?? "", html: await (body.get("files") as Blob).text(), wait: String(body.get("waitForExpression")), width: String(body.get("paperWidth")) });
    if (status !== 200) { res.writeHead(status).end("busy"); return; }
    res.writeHead(200, { "content-type": "application/pdf" }).end(`%PDF-1.4\n1 0 obj\n<</Title ${hexTitle(title)}\n/Creator (Chromium)>>\nendobj\n%%EOF`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  process.env.RESLOPE_GOTENBERG_URL = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(async () => {
  delete process.env.RESLOPE_GOTENBERG_URL;
  await new Promise((resolve) => server.close(resolve));
});
afterEach(() => { title = "layout:[]"; status = 200; received = []; });

it("reads Chromium's PDF title in both encodings", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  expect(pdfTitle(enc(`<</Title ${hexTitle("layout:[\"Привет\"]")}>>`))).toBe("layout:[\"Привет\"]");
  expect(pdfTitle(enc("<</Title (layout:[\\(x\\)])>>"))).toBe("layout:[(x)]");
  expect(pdfTitle(enc("<</Creator (Chromium)>>"))).toBeNull();
});

it("renders the preview at 1280x800 with a nonce-only check script and returns its findings", async () => {
  title = 'layout:["text leaves the frame: \\"Checkout\\"","a shape covers text: \\"−84%\\""]';
  const result = await checkPreviewLayout("<!doctype html><body><p>Checkout</p><script>alert(1)</script></body>");
  expect(result).toEqual({ checked: true, problems: ["text leaves the frame: \"Checkout\"", "a shape covers text: \"−84%\""] });
  const [call] = received;
  expect(call.path).toBe("/forms/chromium/convert/html");
  expect(call.width).toBe(String(1280 / 96));
  expect(call.wait).toBe("window.__previewLayoutChecked === true");
  const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(call.html)?.[1];
  expect(call.html.startsWith("<!doctype html><meta http-equiv=\"Content-Security-Policy\"")).toBe(true);
  expect(call.html).toContain(`<script nonce="${nonce}">`);
  expect(call.html.match(/nonce="/g)).toHaveLength(1);
});

it("waits long enough for a browser that starts on demand", async () => {
  const limit = vi.spyOn(AbortSignal, "timeout");
  try {
    await checkPreviewLayout("<p>x</p>");
    expect(limit).toHaveBeenCalledWith(20_000);
  } finally { limit.mockRestore(); }
});

it("reports a skipped check instead of failing", async () => {
  status = 503;
  expect(await checkPreviewLayout("<p>x</p>")).toEqual({ checked: false, reason: "renderer answered 503" });
  status = 200; title = "Untitled";
  expect(await checkPreviewLayout("<p>x</p>")).toEqual({ checked: false, reason: "the check did not report" });
  const saved = process.env.RESLOPE_GOTENBERG_URL;
  delete process.env.RESLOPE_GOTENBERG_URL;
  try {
    expect(await checkPreviewLayout("<p>x</p>")).toEqual({ checked: false, reason: "no renderer is configured on this server" });
  } finally { process.env.RESLOPE_GOTENBERG_URL = saved; }
});
