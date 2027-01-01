import { cloneElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Banner, Button, Dialog, Field, Input, Menu, MenuItem, Row, Rows, Segmented, Switch, ToastRegion, useToast } from "@reslope/ui/design";
import "inter-ui/inter-variable.css";
import "../../apps/web/src/tailwind.css";
import "@reslope/ui/design/tokens.css";

/** Names what `find` picks in a part, so that the test can ask for it. The parts themselves take no such name. */
function Part({ names, children }: { names: Record<string, string>; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { for (const [name, find] of Object.entries(names)) box.current!.querySelector(find)!.setAttribute("data-part", name); });
  return <div ref={box}>{children}</div>;
}

const button = (name: string, element: React.ReactElement) => cloneElement(element, { "data-part": name } as object);

function Said() {
  const { add } = useToast(), said = useRef(false);
  useEffect(() => { if (!said.current) { said.current = true; add({ title: "Copied", timeout: 0 }); } });
  return null;
}

document.body.className = "text-foreground";
/** The parts that open stand in the page beside the others. Only how they look counts here. */
createRoot(document.getElementById("root")!).render(<ToastRegion>
  {button("primary", <Button variant="primary">Open</Button>)}{button("secondary", <Button>Open</Button>)}{button("ghost", <Button variant="ghost">Open</Button>)}
  {button("danger", <Button variant="danger">Remove</Button>)}{button("small", <Button size="sm">Open</Button>)}{button("icon", <Button variant="ghost" size="sm" iconOnly aria-label="Open">x</Button>)}
  {button("disabled", <Button disabled>Open</Button>)}
  <Part names={{ switch: ".ds-switch", "switch on": ".ds-switch:checked" }}><Switch readOnly checked={false} /><Switch readOnly checked /></Part>
  <Part names={{ segmented: ".ds-segmented", "segment on": "[data-checked].ds-segment", segment: "[data-unchecked].ds-segment" }}>
    <Segmented aria-label="Segmented" value="one" onValueChange={() => {}} options={[{ value: "one", label: "One" }, { value: "two", label: "Two" }]} /></Part>
  <Part names={{ label: ".ds-label", input: ".ds-input" }}><Field label="Address"><Input placeholder="Address" /></Field></Part>
  <Part names={{ banner: ".ds-banner", "banner title": ".ds-banner .font-medium" }}><Banner title="Title">Text</Banner></Part>
  <Part names={{ "banner good": ".ds-banner" }}><Banner tone="success">Text</Banner></Part>
  <Part names={{ "banner bad": ".ds-banner" }}><Banner tone="danger">Text</Banner></Part>
  <Part names={{ rows: ".ds-rows", "row title": ".ds-row-title", "row note": ".ds-row-description" }}><Rows><Row title="Title" description="Note" /></Rows></Part>
  <Menu open trigger={<Button>Menu</Button>}><MenuItem label="Open" /></Menu>
  <Dialog open title="Title" />
  <Said />
</ToastRegion>);
