import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { Folder, X } from "lucide-react";
import { createRoot } from "react-dom/client";
import { Button, EmptyState, Menu, MenuItem } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";

const long = "W".repeat(80);
const show = location.hash.slice(1);
createRoot(document.getElementById("root")!).render(<UiProvider t={text => text} path={path => path}>
  {show === "row" && <header className="flex" data-long><Button size="sm" iconOnly aria-label="Close"><X /></Button><h1 className="m-0 truncate">{long}</h1><Button size="sm" iconOnly aria-label="More"><X /></Button></header>}
  {show === "empty" && <div className="overflow-auto" data-long><EmptyState title="Nothing found">{`No artifact matches “${long}”.`}</EmptyState></div>}
  {show === "menu" && <Menu defaultOpen className="w-54" trigger={<Button>Open</Button>}><MenuItem icon={<Folder />} label={long} /></Menu>}
</UiProvider>);
