import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LucideProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import AuthorizationConsole from "@reslope/ui/sharing/authorization-console";

const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={words} path={path => path}><LucideProvider><AuthorizationConsole /></LucideProvider></UiProvider>
</StrictMode>);
