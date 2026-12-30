import { browserRandomId } from "@reslope/ui/browser-random-id";
import type { CreateShortcut } from "../shortcut-editor";

type Result = Awaited<ReturnType<CreateShortcut>> | "failed";
declare global {
  interface Window {
    reslopeShortcut?: {
      take(): { id: string; input: Parameters<CreateShortcut>[0] } | undefined;
      finish(id: string, result: Result): void;
    };
  }
}

// Like Get and Send, this navigation only asks the desktop shell for an action.
// No label or artifact address goes into browser history or a network request.
export function createShortcut(base: string): CreateShortcut {
  return input => new Promise((resolve, reject) => {
    if (window.reslopeShortcut) return resolve("cancelled");
    const id = browserRandomId();
    let waiting = true;
    const timeout = setTimeout(() => finish(id, "unsupported"), 5000);
    function finish(request: string, result: Result) {
      if (id !== request) return;
      clearTimeout(timeout);
      delete window.reslopeShortcut;
      if (result === "failed") reject(new Error("Shortcut unavailable"));
      else resolve(result);
    }
    window.reslopeShortcut = {
      take() {
        if (!waiting) return;
        waiting = false;
        clearTimeout(timeout);
        return { id, input };
      },
      finish,
    };
    location.assign(base + "/api/desktop/create-shortcut");
  });
}
