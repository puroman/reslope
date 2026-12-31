import { contextBridge, ipcRenderer } from "electron";
import { calls } from "./calls";

// Only the app's own view loads this script. It passes on the calls in the list and nothing else.
contextBridge.exposeInMainWorld("reslope", {
  ...Object.fromEntries(Object.keys(calls).map(name => [name, (...values: unknown[]) => ipcRenderer.invoke(name, ...values)])),
  onState: (listener: (state: unknown) => void) => {
    ipcRenderer.on("state", (_event, state, beforeSwitch?: number) => {
      listener(state);
      // The server views and this strip paint independently. Acknowledge a
      // shortcut switch only after the neutral strip has had a frame to draw.
      if (beforeSwitch !== undefined) requestAnimationFrame(() => requestAnimationFrame(() => {
        ipcRenderer.send("strip-ready", beforeSwitch);
      }));
    });
  },
  onLink: (listener: (link: unknown) => void) => { ipcRenderer.on("link", (_event, link) => listener(link)); },
  onShow: (listener: (screen: unknown) => void) => { ipcRenderer.on("show", (_event, screen) => listener(screen)); },
});
