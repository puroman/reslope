import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDocumentConversion, gotenberg } from "@/lib/convert";
import { ConversionError, type Converter } from "@/lib/documents/convert";
import type { NormalizedUpload } from "@/lib/types";
import { normalizeUpload } from "@/lib/upload";
import { u8 } from "./helpers";

const slides = "港口.pptx";
const packed = u8("PK\x03\x04 archive");
const print = u8("%PDF-1.7\nTimetable preview");
const upload = (filename = slides, bytes: Uint8Array = packed) => normalizeUpload({ mode: "file", filename, bytes });
const render = (toPdf: Converter["toPdf"]) => applyDocumentConversion(upload(), { toPdf });
const page = (site: NormalizedUpload) => new TextDecoder().decode(site.files[0].bytes);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function fallback(site: NormalizedUpload, reason: string) {
  expect(site.files.map(part => part.relpath)).toEqual(["index.html", "original/" + slides]);
  expect(site.files[1].bytes).toEqual(packed);
  expect(page(site)).toContain("Download file");
  expect(page(site)).toContain(reason);
  expect(page(site)).not.toContain("/vendor/pdfjs/");
}

describe("Adding a printable copy to an upload", () => {
  it("gives the viewer a PDF and preserves the source bytes", async () => {
    const convert = vi.fn(async () => print);
    const result = await render(convert);
    expect(convert).toHaveBeenCalledWith(slides, packed, expect.any(AbortSignal));
    expect(result.files.map(part => part.relpath)).toEqual(["index.html", "preview.pdf", "original/" + slides]);
    expect(result.files[1].bytes).toEqual(print);
    expect(result.files[2].bytes).toEqual(packed);
    expect(page(result)).toContain("/vendor/pdfjs/pdf.min.mjs");
    expect(page(result)).toContain("preview.pdf");
  });

  it.each(["旧时刻表.doc", "旧航线.ppt"])("converts legacy %s", async name => {
    const original = Uint8Array.of(208, 207, 17, 224, 161, 177, 26, 225, 0);
    const result = await applyDocumentConversion(upload(name, original), { toPdf: async () => print });
    expect(result.files[1]).toEqual({ relpath: "preview.pdf", bytes: print });
    expect(result.files[2].bytes).toEqual(original);
  });

  it("returns the same download card when conversion is disabled", async () => {
    const card = upload();
    expect(await applyDocumentConversion(card, null)).toBe(card);
  });

  it("asks a pictures-only service for nothing", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    vi.stubEnv("RESLOPE_GOTENBERG_URL", "http://pictures.test");
    vi.stubEnv("RESLOPE_OFFICE_PREVIEWS", "off");
    const card = upload();
    expect(await applyDocumentConversion(card)).toBe(card);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["PDF", "HTML"])("bypasses the service for %s", async kind => {
    const input = kind === "PDF" ? upload("车站.pdf", print) :
      normalizeUpload({ mode: "paste", html: "<html><head><title>Day</title></head><body>Bay</body></html>" });
    const toPdf = vi.fn(async () => print);
    expect(await applyDocumentConversion(input, { toPdf })).toBe(input);
    expect(toPdf).not.toHaveBeenCalled();
  });

  it("shows a known HTTP failure on the original download", async () => {
    const reason = "Conversion failed (HTTP 500)";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fallback(await render(async () => { throw new ConversionError(reason); }), reason);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(reason), "");
  });

  it("reports the generic reason to the reader and logs the underlying exception", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause = new TypeError("unexpected renderer response");
    const result = await render(async () => { throw cause; });
    fallback(result, "Conversion failed");
    expect(page(result)).not.toContain(cause.message);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(slides), cause);
  });

  it.each(["%PDF-", "%PDF-harbour"])("needs no version number after the signature in %s", async start => {
    const result = await render(async () => u8(start));
    expect(result.files[1]).toEqual({ relpath: "preview.pdf", bytes: u8(start) });
  });

  it("refuses output without a PDF signature", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fallback(await render(async () => u8("failed")), "The converter did not return a PDF");
  });

  it.each([
    ["combined and file", 64, 48], ["file only", 256, 48], ["combined only", 64, 64],
  ] as const)("enforces the %s budget without losing the original", async (_, total, individual) => {
    vi.stubEnv("RESLOPE_MAX_BYTES", String(total * 1024));
    vi.stubEnv("RESLOPE_MAX_FILE_BYTES", String(individual * 1024));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bytes = new Uint8Array(60 * 1024);
    bytes.set(print);
    fallback(await render(async () => bytes), "preview is too large");
  });
});

describe("A single conversion slot", () => {
  async function occupied(ms: number) {
    vi.useFakeTimers();
    vi.stubEnv("RESLOPE_CONVERT_CONCURRENCY", "1");
    vi.stubEnv("RESLOPE_CONVERT_TIMEOUT_MS", String(ms));
    vi.spyOn(console, "error").mockImplementation(() => {});
    let finish!: (result: Uint8Array) => void;
    const pending = new Promise<Uint8Array>(resolve => { finish = resolve; });
    const order: string[] = [];
    const send = (id: string) => render(async () => {
      order.push(id);
      return id === "current" ? pending : print;
    });
    const first = send("current");
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["current"]);
    return { send, order, release: () => { finish(print); return first; } };
  }

  it("admits waiting uploads in arrival order", async () => {
    const { send, order, release } = await occupied(5000);
    const ferry = send("ferry"), rail = send("rail");
    await vi.advanceTimersByTimeAsync(30);
    expect(order).toEqual(["current"]);
    await Promise.all([release(), ferry, rail]);
    expect(order).toEqual(["current", "ferry", "rail"]);
  });

  it("removes all ten expired waiters before another request", async () => {
    const { send, release } = await occupied(200);
    try {
      const waiting = Array.from({ length: 10 }, (_, i) => send(String(i)));
      await vi.advanceTimersByTimeAsync(200);
      for (const response of await Promise.all(waiting)) fallback(response, "Timed out waiting in the conversion queue");
      const next = send("new");
      await vi.advanceTimersByTimeAsync(200);
      fallback(await next, "Timed out waiting in the conversion queue");
      expect(page(await next)).not.toContain("queue is full");
    } finally { await release(); }
  });

  it("times out the queued page while the current upload can still complete", async () => {
    const { send, release } = await occupied(300);
    await vi.advanceTimersByTimeAsync(20);
    const waiting = send("ocean");
    // The waiter gives up at 320 ms, so the first result arrives after its own 300 ms are over.
    await vi.advanceTimersByTimeAsync(300);
    const first = await release();
    fallback(await waiting, "Timed out waiting in the conversion queue");
    expect(first.files[1]).toMatchObject({ relpath: "preview.pdf", bytes: print });
  });
});

it("posts the original Office file as multipart to the configured converter", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array(print)));
  vi.stubGlobal("fetch", request);
  const signal = AbortSignal.timeout(60_000);
  const bytes = await gotenberg("https://converter.example.test").toPdf(slides, packed, signal);
  expect(bytes).toEqual(print);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("https://converter.example.test/forms/libreoffice/convert");
  expect(init).toMatchObject({ method: "POST", signal });
  const sent = (init!.body as FormData).get("files") as File;
  expect(sent.name).toBe(slides);
  expect(new Uint8Array(await sent.arrayBuffer())).toEqual(packed);
});
