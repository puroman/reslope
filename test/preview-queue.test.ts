import { PreviewQueue } from "@reslope/ui/feed/preview-queue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("When a feed card may start its preview", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function cards(queue: PreviewQueue) {
    const started: number[] = [];
    const releases = new Map<number, () => void>();
    const add = (id: number) => queue.enqueue(done => {
      started.push(id);
      releases.set(id, done);
    });
    return { started, add, finish: (id: number) => releases.get(id)!() };
  }

  it("skips a withdrawn card when the only slot becomes free", () => {
    const feed = cards(new PreviewQueue());
    feed.add(1);
    const withdraw = feed.add(2);
    feed.add(3);
    withdraw();
    expect(feed.started).toEqual([1]);
    feed.finish(1);
    feed.finish(1);
    vi.runAllTimers();
    expect(feed.started).toEqual([1, 3]);
  });

  it("can start a third card while the second is still loading", () => {
    const feed = cards(new PreviewQueue(2));
    [1, 2, 3].forEach(feed.add);
    expect(feed.started).toEqual([1, 2]);
    feed.finish(1);
    vi.runAllTimers();
    expect(feed.started).toEqual([1, 2, 3]);
  });

  it("two completion signals release just one place after the pause, in arrival order", () => {
    const feed = cards(new PreviewQueue());
    [1, 2, 3].forEach(feed.add);
    feed.finish(1);
    feed.finish(1);
    vi.advanceTimersByTime(149);
    expect(feed.started).toEqual([1]);
    vi.advanceTimersByTime(1);
    expect(feed.started).toEqual([1, 2]);
    feed.finish(2);
    vi.runAllTimers();
    expect(feed.started).toEqual([1, 2, 3]);
  });
});
