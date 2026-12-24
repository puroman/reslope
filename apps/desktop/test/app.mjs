// Starts the built app. Links are reported to the test instead of opening the system browser, and the test can look into each view.
import { app, BaseWindow, shell } from "electron";

shell.openExternal = async address => { process.send({ opened: address }); };
/** The app's own view first, then the servers in the order in which they were opened. */
const views = [];
app.on("web-contents-created", (_event, contents) => {
  const view = views.push(contents) - 1;
  contents.on("before-mouse-event", (_event, { type, x, y, button }) => process.send({ note: `view ${view} ${type} ${button} ${x},${y}` }));
});

const actions = {
  /** Clicks a point of a view with the mouse. */
  async click(view, x, y) {
    const input = views[view].debugger;
    if (!input.isAttached()) input.attach();
    for (const type of ["mousePressed", "mouseReleased"]) await input.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  },
  key: (view, keyCode, modifiers) => views[view].sendInputEvent({ type: "keyDown", keyCode, modifiers }),
  run: (view, script) => views[view].executeJavaScript(script),
  address: view => views[view].getURL(),
  preload: view => views[view]._getPreloadScript()?.filePath ?? null,
  closed: view => views[view].isDestroyed(),
  /** The views from back to front, without hidden ones. */
  order: () => BaseWindow.getAllWindows()[0].contentView.children.filter(view => view.getVisible()).map(view => views.indexOf(view.webContents)),
};
process.on("message", async ([id, action, ...values]) => {
  try { process.send({ id, result: await actions[action](...values) }); } catch (error) { process.send({ id, error: String(error) }); }
});
await import("../dist/main.js");
