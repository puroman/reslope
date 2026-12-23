import { describe, expect, it } from "vitest";
import { agentRequest } from "@reslope/ui/comments/core/handoff";
import { PIN, pinSpots } from "@reslope/ui/comments/core/pins";

const room = { width: 800, height: 600 };
const place = (threadId: string, y: number, change: object = {}) => ({ threadId, x: 100, y, width: 400, height: 20, edge: 500, seen: true, ...change });

describe("where pins stand", () => {
  it("puts a pin beside the block, level with its first line", () => {
    expect(pinSpots([place("a", 100), place("tall", 300, { height: 200 })], room)).toEqual([{ x: 506, y: 96, ids: ["a"] }, { x: 506, y: 300, ids: ["tall"] }]);
  });
  it("shares one pin between comments that would cover each other", () => {
    expect(pinSpots([place("a", 100), place("b", 100 + PIN - 1), place("c", 100 + PIN)], room).map(({ ids }) => ids)).toEqual([["a", "b"], ["c"]]);
  });
  it("stays inside the page and leaves out what is scrolled away", () => {
    expect(pinSpots([place("wide", 100, { edge: 5000 }), place("top", -10), place("gone", 200, { seen: false })], room))
      .toEqual([{ x: 756, y: 96, ids: ["wide"] }, { x: 506, y: 2, ids: ["top"] }]);
  });
});

it("gives an agent the addresses of the comments, never their text", () => {
  const request = agentRequest({ address: "https://reslope.example/s/demo", slug: "demo", threadIds: ["t1", "t2"] });
  expect(request).toContain("https://reslope.example/s/demo");
  expect(request).toContain("- t1\n- t2");
  expect(request).toContain("reslope comments read demo <id>");
});
