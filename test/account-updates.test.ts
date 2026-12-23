// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider, useSearchParams } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import ClaimArtifacts from "@reslope/ui/account/claim-artifacts";
import { usePackageJobs } from "@reslope/ui/account/use-package-jobs";
import { WelcomeNotice } from "../apps/web/src/welcome-notice";

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function deferred() {
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  return { pending, finish };
}

const changed = () => { window.dispatchEvent(new StorageEvent("storage", { key: AUTH_CHANGE_KEY })); };

it("does not save a completed job or its edit credential across a session change", async () => {
  const read = deferred();
  vi.stubGlobal("fetch", () => read.pending);
  function Tasks() {
    const { jobs } = usePackageJobs("sam");
    return h("p", {}, jobs.map(job => job.title).join());
  }
  await act(async () => root.render(h(Tasks)));
  await act(async () => changed());
  await act(async () => read.finish(Response.json({ jobs: [
    { versionId: "ver_example", status: "completed", title: "First account", result: { slug: "notes", editToken: "fixture" } },
  ] })));
  expect(localStorage.getItem("sites:editToken:notes")).toBeNull();
  expect(host.textContent).not.toContain("First account");
});

it("allows one claim and ignores a reply after account replacement", async () => {
  const claim = deferred(), onClaimed = vi.fn();
  const send = vi.fn((_url: string, init?: RequestInit) => init?.method === "POST" ? claim.pending :
    Promise.resolve(Response.json({ sites: [{ id: "site_a", slug: "a", title: "Draft" }], defaultTenant: { id: "studio", name: "Studio" } })));
  vi.stubGlobal("fetch", send);
  const props = { accountId: "sam", onClaimed };
  await act(async () => root.render(h(ClaimArtifacts, props)));
  const submit = host.querySelector<HTMLButtonElement>(".claim-submit")!;
  await act(async () => { submit.click(); submit.click(); });
  const writes = send.mock.calls.filter(([, init]) => init?.method === "POST");
  await act(async () => changed());
  await act(async () => claim.finish(Response.json({ adopted: 1 })));
  expect.soft(writes).toHaveLength(1);
  expect(onClaimed).not.toHaveBeenCalled();
  expect(host.querySelector(".claim-success")).toBeNull();
});

it("clears welcome from router state without reloading the page data or losing the hash", async () => {
  history.replaceState(null, "", "/team/filter?welcome=0&q=plan#here");
  vi.stubGlobal("fetch", async () => Response.json({ user: { id: "sam" } }));
  function Filter() {
    const [query] = useSearchParams();
    return h("output", {}, query.toString());
  }
  const loader = vi.fn(() => null);
  const router = createBrowserRouter([{ id: "filter", path: "filter", loader, element: h("div", {}, h(WelcomeNotice), h(Filter)) }],
    { basename: "/team", hydrationData: { loaderData: { filter: null } } });
  try {
    await act(async () => root.render(h(RouterProvider, { router })));
    expect(location.pathname + location.search + location.hash).toBe("/team/filter?q=plan#here");
    expect(host.querySelector("output")?.textContent).toBe("q=plan");
    expect(host.querySelector("[role=status]")?.textContent).toBe("Signed in");
    expect(loader).not.toHaveBeenCalled();
  } finally { router.dispose(); history.replaceState(null, "", "/"); }
});

it("does not let a slow list undo a successful retry", async () => {
  const old = deferred(), fresh = deferred();
  const failed = { versionId: "ver_retry", status: "failed", title: "Notes" };
  const queued = { ...failed, status: "queued" };
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json({ jobs: [failed] }))
    .mockReturnValueOnce(old.pending)
    .mockResolvedValueOnce(Response.json(queued))
    .mockReturnValue(fresh.pending);
  vi.stubGlobal("fetch", send);
  function Tasks() {
    const { jobs, retry } = usePackageJobs("sam");
    return h("button", { onClick: () => void retry(jobs[0]) }, jobs[0]?.status);
  }
  await act(async () => root.render(h(Tasks)));
  await act(async () => { window.dispatchEvent(new Event("package-job-submitted")); });
  await act(async () => host.querySelector("button")!.click());
  expect(host.textContent).toBe("queued");
  await act(async () => old.finish(Response.json({ jobs: [failed] })));
  expect(host.textContent).toBe("queued");
  await act(async () => fresh.finish(Response.json({ jobs: [{ ...queued, status: "processing" }] })));
  expect(host.textContent).toBe("processing");
});

it("identifies the displayed account and clears the previous list on a conflict", async () => {
  const send = vi.fn().mockResolvedValueOnce(Response.json({ jobs: [{ title: "Old task" }] }))
    .mockResolvedValueOnce(Response.json({}, { status: 409 }));
  vi.stubGlobal("fetch", send);
  function Tasks() {
    const { jobs, error } = usePackageJobs("sam");
    return h("output", {}, jobs[0]?.title, error);
  }
  await act(async () => root.render(h(Tasks)));
  expect(host.textContent).toBe("Old task");
  await act(async () => { window.dispatchEvent(new Event("package-job-submitted")); });
  expect(host.textContent).not.toContain("Old task");
  expect(host.textContent).toContain("account changed");
  expect(new Headers(send.mock.calls[0][1].headers).get("x-reslope-account")).toBe("sam");
});
