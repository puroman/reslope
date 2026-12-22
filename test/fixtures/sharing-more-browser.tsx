import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Button, Dialog } from "@reslope/ui/design";
import SharingMore from "@reslope/ui/sharing/sharing-more";
import "@reslope/ui/design/tokens.css";
import "../../packages/ui/sharing/sharing-surfaces.css";

function Fixture() {
  const [selected, setSelected] = useState("");
  return <Dialog open title="Share artifact" headerActions={<>
    <SharingMore data={null} disabled={false} onLinks={() => setSelected("links")} onViews={() => setSelected("views")}
      onAction={setSelected} />
    <Button id="outside">Outside</Button>
  </>}>
    <p id="outside-text" style={{ margin: "160px 0 0" }}>Main link access</p>
    <output id="selected">{selected}</output>
  </Dialog>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
