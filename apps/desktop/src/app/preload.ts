import { contextBridge, ipcRenderer } from "electron";
import { calls } from "./calls";

// Only the app's own view loads this script. It passes on the calls in the list and nothing else.
contextBridge.exposeInMainWorld("reslope", {
  ...Object.fromEntries(Object.keys(calls).map(name => [name, (...values: unknown[]) => ipcRenderer.invoke(name, ...values)])),
  onState: (listener: (state: unknown) => void) => {
    ipcRenderer.on("state", (_event, state, beforeSwitch?: number) => {
      listener(state);
      // The server views and this strip paint independently. Acknowledge a
      // change only after the strip has had a frame to draw. The window needs
      // its size where the strip lies on the page.
      if (beforeSwitch !== undefined) requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        const { right = 0, bottom = 0 } = document.querySelector(".strip")?.getBoundingClientRect() ?? {};
        ipcRenderer.send("strip-ready", beforeSwitch, Math.ceil(right), Math.ceil(bottom));
      })));
    });
  },
  onLink: (listener: (link: unknown) => void) => { ipcRenderer.on("link", (_event, link) => listener(link)); },
  onShow: (listener: (screen: unknown) => void) => { ipcRenderer.on("show", (_event, screen) => listener(screen)); },
});
