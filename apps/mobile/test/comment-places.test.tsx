import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { usePlaces, type Places } from "../src/screens/comment-places.ts";

type View = Parameters<Places["onHeight"]>[2];

/** Without a phone: its clock, its frames and what scrolls are made by hand. */
describe("where the list and a discussion are after a turn", () => {
  let root: Root, places: Places, now: number, frames: (() => void)[], went: number[];
  const view = { scrollTo: ({ y }: { y: number }) => { went.push(y); } } as unknown as View;
  const Screen = ({ side }: { side: boolean }) => { places = usePlaces(side, true); return null; };
  const turn = (side: boolean) => act(async () => root.render(<Screen side={side} />));
  const scroll = (name: string, y: number, height: number, box = 300) => places.onScroll(name, { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 0, height }, layoutMeasurement: { width: 0, height: box } } } as Parameters<Places["onScroll"]>[1]);
  const frame = () => { now += 16; for (const run of frames.splice(0)) run(); };
  const measure = (name: string, height: number) => { places.onHeight(name, height, view); frame(); };
  const real = globalThis.requestAnimationFrame;
  beforeEach(async () => {
    [now, frames, went] = [1000, [], []];
    root = createRoot(document.createElement("div"));
    await turn(false);
    mock.method(Date, "now", () => now);
    globalThis.requestAnimationFrame = run => frames.push(() => run(now));
  });
  afterEach(async () => {
    globalThis.requestAnimationFrame = real;
    mock.restoreAll();
    await act(async () => root.unmount());
  });

  for (const name of ["list", "thread-1"]) describe(name, () => {
    /** A quarter down, then the phone turns. */
    const turned = async () => { scroll(name, 500, 2000); await turn(true); };
    const restored = async () => { await turned(); measure(name, 1600); scroll(name, 400, 1600); assert.deepEqual(went.splice(0), [400]); };
    const drag = () => { places.release(name); scroll(name, 800, 1600); };

    it("finds its place again with each height, also when what it did itself is reported", async () => {
      await turned();
      for (const height of [4000, 1200, 1600]) { measure(name, height); scroll(name, height / 4, height); now += 200; }
      assert.deepEqual(went, [1000, 300, 400]);
    });

    it("stays where the person drags it, whatever its height becomes", async () => {
      await restored();
      now += 350;
      drag();
      now += 250;
      measure(name, 1760);
      assert.deepEqual(went, []);
    });

    it("keeps the place it was dragged to when the phone turns back at once", async () => {
      await restored();
      now += 350;
      drag();
      now += 450;
      await turn(false);
      measure(name, 2000);
      assert.deepEqual(went, [1000]);
    });

    it("a drag also stops a frame that still waits", async () => {
      await restored();
      places.onHeight(name, 1760, view);
      places.release(name);
      frame();
      assert.deepEqual(went, []);
    });

    it("stays where TalkBack, VoiceOver or a mouse wheel moves it, which tell of no drag", async () => {
      await restored();
      scroll(name, 800, 1600);
      measure(name, 1760);
      assert.deepEqual(went, []);
      await turn(false);
      measure(name, 2000);
      assert.deepEqual(went, [1000]);
    });

    it("also from its start, where nothing had to be found", async () => {
      scroll(name, 0, 2000);
      await turn(true);
      measure(name, 1600);
      // The old one still says where it was.
      scroll(name, 700, 2000);
      measure(name, 1700);
      assert.deepEqual(went.splice(0), [0, 0]);
      scroll(name, 300, 1700);
      measure(name, 1760);
      assert.deepEqual(went, []);
    });

    it("takes no move of the system for one of a person", async () => {
      await turned();
      places.onHeight(name, 1600, view);
      // It has not gone there yet.
      scroll(name, 0, 1600);
      frame();
      scroll(name, 400, 1600);
      // More of it is seen, or it is longer.
      scroll(name, 350, 1600, 500);
      scroll(name, 350, 1700);
      measure(name, 1760);
      assert.deepEqual(went, [400, 440]);
    });

    it("stays where the app itself goes, before and after the first height, and also when a frame still waits", async () => {
      await turned();
      places.leave(name);
      measure(name, 1600);
      assert.deepEqual(went, []);
      scroll(name, 800, 1600);
      await turn(false);
      measure(name, 2000);
      assert.deepEqual(went.splice(0), [1000]);
      places.onHeight(name, 2100, view);
      places.leave(name);
      frame();
      measure(name, 2200);
      assert.deepEqual(went, []);
    });

    it("keeps the place where the app went without a move, for the next turn", async () => {
      await restored();
      places.leave(name);
      await turn(false);
      measure(name, 2000);
      assert.deepEqual(went, [500]);
    });
  });
});
