import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LucideProvider, TooltipProvider } from "@reslope/ui/design";
import NotificationBell from "@reslope/ui/notifications";
import { UiProvider } from "@reslope/ui/runtime";

const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={words} path={path => path}><LucideProvider><TooltipProvider>
    <header className="site-header"><NotificationBell signedIn /></header>
  </TooltipProvider></LucideProvider></UiProvider>
</StrictMode>);
