// Starts the built app. Links are reported to the test instead of opening the system browser, and the test can click.
import { app, shell } from "electron";

shell.openExternal = async address => { process.send({ opened: address }); };
app.on("web-contents-created", (_event, contents) => {
  contents.on("before-mouse-event", (_event, { type, x, y, button }) => process.send({ note: `app ${type} ${button} ${x},${y}` }));
  process.on("message", async ([x, y]) => {
    const input = contents.debugger;
    if (!input.isAttached()) input.attach();
    for (const type of ["mousePressed", "mouseReleased"]) {
      await input.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  });
});
await import("../dist/main.js");
