import MoreMenu from "@reslope/ui/more-menu";
import { createRoot } from "react-dom/client";

const labels = ["Save latest version as a completely independent new site", "Delete"];

function ActionRail() {
  const rail = {
    position: "absolute", top: 450, right: 10,
    width: "calc(100% - 20px)", overflowX: "auto",
  } as const;
  const track = { display: "flex", width: "100%", justifyContent: "flex-end" };
  return (
    <div id="trigger-rail" style={rail}>
      <div id="trigger-track" style={track}>
        <MoreMenu iconOnly label="Actions">
          {labels.map(label => <button key={label} className="menu-item" role="menuitem">{label}</button>)}
        </MoreMenu>
      </div>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<>
  <input id="outside" aria-label="Outside focus target" />
  <ActionRail />
</>);
