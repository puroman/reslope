import { act } from "react";

const { setTimeout: wait } = globalThis;
/** Waits as long as a busy computer needs until this is on the screen and can be pressed. */
async function there(find: () => Element | null | undefined) {
  for (let each = 0; each < 400; each++) {
    const element = find();
    if (element && element.getAttribute("aria-disabled") !== "true") return element as HTMLElement;
    await act(() => new Promise(done => { wait(done, 10); }));
  }
  throw new Error(`Cannot be pressed after 4 seconds: ${find}`);
}
/** Presses what this finds once it is there, and gives the screen a moment. */
export async function press(find: () => Element | null | undefined) {
  const element = await there(find);
  await act(async () => element.click());
  await act(() => new Promise(done => { wait(done, 10); }));
}
