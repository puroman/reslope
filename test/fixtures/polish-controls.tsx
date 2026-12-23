import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { X } from "lucide-react";
import { createRoot } from "react-dom/client";
import { Banner, Button, Checkbox, ChoiceGroup, ChoiceItem, Input, NavItem, Pressable, SearchField, Segmented, Select, Switch, Tab, TabList, Tabs, Textarea, touchLink } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";

createRoot(document.getElementById("root")!).render(<UiProvider t={text => text} path={path => path}>
  <main style={{ display: "grid", gap: 60, justifyItems: "start", padding: 40 }}>
    <Button size="xs">Small</Button>
    <Button size="sm" variant="secondary">Secondary</Button>
    <Button size="sm" variant="ghost" iconOnly aria-label="Close"><X /></Button>
    <Button variant="menu">Menu row</Button>
    <Input aria-label="Name" />
    <Textarea aria-label="Note" />
    <Select aria-label="Role"><option>Viewer</option></Select>
    <SearchField aria-label="Search" placeholder="Search" />
    <Pressable>#tag</Pressable>
    <a className={touchLink} href="#guide">Guide</a>
    <NavItem href="#yours">Yours</NavItem>
    <Tabs defaultValue="all"><TabList><Tab value="all">All</Tab></TabList></Tabs>
    <Segmented aria-label="Layout" value="a" onValueChange={() => {}} options={[{ value: "a", label: "A", icon: <X />, iconOnly: true }, { value: "b", label: "B", icon: <X />, iconOnly: true }]} />
    <label><Checkbox /> Include</label>
    <label><Switch /> Comments</label>
    <ChoiceGroup aria-label="Access" defaultValue="team"><ChoiceItem value="team" title="Team" /><ChoiceItem value="private" title="Private" /></ChoiceGroup>
    <Button size="sm" variant="glass" iconOnly aria-label="More"><X /></Button>
    <svg className="spin" width="16" height="16" />
  </main>
  <Banner tone="danger" title="Not enough storage" actions={<Button size="sm" variant="secondary">Choose something to delete</Button>}>This upload needs 46 MB and 30 MB are left.</Banner>
</UiProvider>);
