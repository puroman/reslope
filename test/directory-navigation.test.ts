import { DirectoryNavigation } from "@reslope/ui/feed/directory-navigation";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function directory(initial: string, replace?: (layout: string) => string) {
  const requests: string[] = [];
  const layouts: string[] = [];
  const editor = new DirectoryNavigation(initial, query => requests.push(query), layout => {
    layouts.push(layout);
    return replace?.(layout);
  });
  const type = (text: string) => editor.change("q", text, 250);
  const latest = () => new URLSearchParams(requests.at(-1));
  return { editor, type, requests, layouts, latest };
}

it("changes layout locally but sends each filter with the current search and no page offset", () => {
  const { editor, type, requests, layouts, latest } = directory("page=2");
  type("draft");
  editor.change("view", "grid");
  expect(layouts).toEqual(["grid"]);
  expect(requests).toEqual([]);
  vi.advanceTimersByTime(250);
  expect(latest().get("q")).toBe("draft");

  for (const filter of ["sort", "folder", "tab", "sharing"]) {
    const count = requests.length;
    type(filter);
    editor.change(filter, "selected");
    expect(requests).toHaveLength(count + 1);
    const sent = latest();
    expect(sent.get(filter)).toBe("selected");
    expect(sent.get("q")).toBe(filter);
    expect(sent.has("page")).toBe(false);
  }
  vi.advanceTimersByTime(250);
  expect(requests).toHaveLength(5);
});

it("continues typing after a space even if the first result arrives mid-word", () => {
  const { editor, type, requests, latest } = directory("");
  type("ab");
  vi.advanceTimersByTime(250);
  expect(latest().get("q")).toBe("ab");
  type("abc ");
  editor.receive(requests[0]);
  expect(editor.snapshot()).toBe("abc ");
  type(editor.snapshot() + "d");
  vi.advanceTimersByTime(250);
  expect(latest().get("q")).toBe("abc d");
  expect(requests).toHaveLength(2);
});

it("writes the chosen layout once to the committed search URL and respects Back", () => {
  let address = new URLSearchParams("tab=owned");
  const { editor, type, requests, layouts } = directory(address.toString(), layout => {
    address.set("view", layout);
    return address.toString();
  });
  type("abc");
  vi.advanceTimersByTime(250);
  editor.change("view", "grid");
  expect(layouts).toEqual([]);
  expect(editor.viewSnapshot()).toBe("grid");

  address = new URLSearchParams(requests[0]);
  editor.receive(address.toString());
  expect(Object.fromEntries(address)).toEqual({ tab: "owned", q: "abc", view: "grid" });
  expect(address.getAll("q")).toEqual(["abc"]);
  expect(editor.viewSnapshot()).toBe("grid");
  expect(requests).toHaveLength(1);
  expect(layouts).toEqual(["grid"]);

  editor.receive(address.toString());
  expect(layouts).toEqual(["grid"]);
  editor.receive("tab=owned&view=list", true);
  expect(editor.viewSnapshot()).toBe("list");
  expect(layouts).toEqual(["grid"]);
});

it("releases the layout change on failed navigation without discarding the query", () => {
  const { editor, layouts } = directory("");
  editor.change("q", "search");
  editor.change("view", "grid");
  expect(layouts).toEqual([]);
  editor.finish("");
  expect(layouts).toEqual(["grid"]);
  expect(editor.snapshot()).toBe("search");
});

it("cancels unsent input on history navigation and accepts the next external search", () => {
  const { editor, type, requests } = directory("q=before");
  type("after");
  editor.receive("q=before", true);
  vi.advanceTimersByTime(300);
  expect(requests).toEqual([]);
  expect(editor.snapshot()).toBe("before");
  editor.receive("q=external");
  expect(editor.snapshot()).toBe("external");
});
