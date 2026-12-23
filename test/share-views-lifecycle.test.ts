import { expect, it, vi } from "vitest";
import ShareViews from "@reslope/ui/sharing/share-views";

const ui = vi.hoisted(() => ({ request: fetch, mount: vi.fn<() => () => void>(), publish: vi.fn() }));
vi.mock("react", async load => ({
  ...await load<typeof import("react")>(),
  useEffect: (start: () => () => void) => ui.mount.mockImplementation(start),
  useState: (initial: unknown) => [initial, ui.publish],
}));
vi.mock("@reslope/ui/runtime", () => ({ useUi: () => ({ locale: "en", t: String, request: ui.request }) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}

it.each(["views", "shares", "incomplete views"])("closing during %s decoding cancels both reads and ignores the late result", async slow => {
  const pending = deferred<unknown>();
  const decoding = deferred<void>();
  const signals: AbortSignal[] = [];
  const request: typeof fetch = async (url, options) => {
    signals.push(options!.signal!);
    const data = String(url).endsWith("/views") ? { views: [], summary: {} } : { shares: [] };
    const response = Response.json(data);
    if (String(url).endsWith("/" + (slow === "shares" ? "shares" : "views"))) response.json = () => { decoding.resolve(); return pending.promise; };
    return response;
  };
  ui.request = request;
  ShareViews({ slug: "report", managedRequest: slow === "views" ? request : undefined });
  const dispose = ui.mount();
  await decoding.promise;
  dispose();
  ui.publish.mockClear();
  pending.resolve(slow === "incomplete views" ? {} : slow === "views" ? { views: [], summary: {} } : { shares: [] });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(signals.map(signal => signal.aborted)).toEqual([true, true]);
  expect(ui.publish).not.toHaveBeenCalled();
});
