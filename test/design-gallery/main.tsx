import * as design from "@reslope/ui/design";
import { createRoot } from "react-dom/client";
import "inter-ui/inter-variable.css";
import "../../apps/web/src/tailwind.css";
import "@reslope/ui/design/tokens.css";
import { Gallery } from "./gallery";
import "./gallery.css";

Object.assign(window, { design });
createRoot(document.getElementById("root")!).render(<Gallery />);
