import { AlertCircle, File, Globe, Grid2X2, Hash, Inbox, Info, List, MoreHorizontal, Pin, Table2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Avatar, Banner, Button, ButtonLink, Card, Checkbox, ChoiceGroup, ChoiceItem, Chip, ConfirmProvider, Count, Dialog,
  Dot, EmptyState, Field, Hint, Input, Kbd, Label, LucideProvider, Menu,
  MenuItem, MenuRadioGroup, MenuRadioItem, NavButton, NavGroup, NavItem, Panel, Popover, Pressable,
  Progress, SearchField, Segmented, Select, Separator, SettingsControls, SettingsItem, SettingsItemSkeleton, SettingsLayout,
  SettingsNavGroup, SettingsPage, SettingsRow, SettingsRows, SettingsSection, SettingsStats, SettingsToolbar,
  Skeleton, Switch, Tab, TabList, TabPanel, Table, TableSkeleton, Tabs, Textarea, Tile, ToastRegion, Tooltip, TooltipProvider,
  useConfirm, useToast,
} from "@reslope/ui/design";

function Specimen({ children }: { children: ReactNode }) {
  return <div className="gallery-specimen">{children}</div>;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="gallery-group"><h2>{title}</h2>{children}</section>;
}

function Fields() {
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key === "/" && event.target === document.body) {
        event.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  return <div className="gallery-stack">
    <Field label="Title" hint="Shown in the feed and link previews."><Input placeholder="Untitled artifact" /></Field>
    <Field label="Access"><Select defaultValue="private">
      <option value="private">Private</option><option value="org">Organization</option><option value="link">Anyone with the link</option>
    </Select></Field>
    <Select variant="ghost" aria-label="Filter activity" defaultValue="all"><option value="all">Activity</option><option value="comments">Comments</option></Select>
    <Field id="gallery-search" label="Search"><SearchField ref={search} placeholder="Search artifacts" shortcut="/" aria-keyshortcuts="/" /></Field>
    <Field id="notes"><Label>Description</Label><Textarea aria-describedby="notes-hint" placeholder="Add a description" />
      <Hint id="notes-hint">Optional</Hint></Field>
  </div>;
}

function Selection() {
  const [view, setView] = useState("grid");
  return <>
    <Specimen>
      <Segmented aria-label="Layout" value={view} onValueChange={setView} options={[
        { value: "grid", label: "Grid", icon: <Grid2X2 aria-hidden="true" />, iconOnly: true },
        { value: "list", label: "List", icon: <List aria-hidden="true" />, iconOnly: true },
        { value: "table", label: "Table", icon: <Table2 aria-hidden="true" />, iconOnly: true },
      ]} />
      <Label className="gallery-control"><Switch defaultChecked /> Switch</Label>
      <Label className="gallery-control"><Checkbox defaultChecked /> Checkbox</Label>
    </Specimen>
    <Tabs defaultValue="all">
      <TabList aria-label="Visibility"><Tab value="all">All <Count>48</Count></Tab><Tab value="private">Private <Count>12</Count></Tab></TabList>
      <TabPanel value="all">All artifacts</TabPanel><TabPanel value="private">Private artifacts</TabPanel>
    </Tabs>
    <Specimen>
      <Chip><Hash size={14} aria-hidden="true" /> project:alpha</Chip>
      <Chip><Globe size={14} aria-hidden="true" /> Public</Chip>
      <Chip tone="success">Published</Chip><Chip tone="warning">Processing</Chip><Chip tone="danger">Failed</Chip>
      <Count>12</Count><Dot label="Unread" /><Avatar name="Sam Kim" tone={1} /><Avatar name="Jun Lee" size="md" tone={2} /><Avatar name="Ana Ruiz" size="lg" tone={3} /><Avatar name="Jae Lee" size="xl" tone={4} />
      <Kbd>⌘</Kbd><Kbd>K</Kbd><Tile label="Reslope" /><Tile size="lg" />
    </Specimen>
  </>;
}

function Feedback() {
  const { add, close } = useToast();
  return <div className="gallery-stack">
    <Banner title="3 artifacts found on this device" icon={<Info />} actions={<Button size="sm" variant="primary">Claim</Button>}>
      Claiming moves them to your account.
    </Banner>
    <Banner title="Storage limit reached" icon={<AlertCircle />} tone="danger">You've used 5 GB of 5 GB.</Banner>
    <Progress label="Uploading" value={62} />
    <Skeleton width="65%" />
    <Specimen>
      <Button onClick={() => add({ title: "Link copied", type: "success" })}>Show toast</Button>
      <Button onClick={() => add({ id: "move", title: "Moved to Launch", type: "success",
        actionProps: { children: "Undo", onClick: () => close("move") } })}>Show undo toast</Button>
    </Specimen>
  </div>;
}

function Overlays() {
  const [audience, setAudience] = useState("private");
  const [response, setResponse] = useState("");
  const { confirm, prompt } = useConfirm();
  return <>
    <Specimen>
      <Dialog trigger={<Button>Dialog</Button>} title="Share artifact" description="Choose who can view this artifact."
        footer={<Button variant="primary">Copy link</Button>}>
        <Field label="Access"><Select><option>Private</option><option>Organization</option></Select></Field>
      </Dialog>
      <Button onClick={async () => {
        setResponse(await confirm({ title: "Delete artifact?", description: "Administrators can restore it from history.",
          confirmLabel: "Delete", danger: true }) ? "Deleted" : "Kept");
      }}>Danger dialog</Button>
      <Button onClick={async () => setResponse(await prompt({
        title: "Edit title", label: "Title", defaultValue: "Q3 pricing review", required: true,
      }) ?? "Cancelled")}>Prompt</Button>
      <Menu trigger={<Button>Menu</Button>}>
        <MenuItem label="Open" icon={<File />} />
        <MenuItem label="Pin" icon={<Pin />} />
        <Separator />
        <MenuItem label="Delete" tone="danger" />
      </Menu>
      <Menu trigger={<Button>Rich menu</Button>}>
        <MenuRadioGroup aria-label="Access" value={audience} onValueChange={setAudience}>
          <MenuRadioItem value="private" label="Private" icon={<File />} description="Only people you invite." />
          <MenuRadioItem value="team" label="Organization" icon={<Globe />} description="Members of your organization." />
        </MenuRadioGroup>
      </Menu>
      <Popover trigger={<Button>Display popover</Button>} label="Display">
        <Field label="Sort"><Select><option>Recently updated</option><option>Title A–Z</option></Select></Field>
      </Popover>
      <Tooltip label="More actions"><Button variant="glass" iconOnly aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></Tooltip>
      <Tooltip label="Focus title search" shortcut="/">
        <Button variant="ghost" aria-keyshortcuts="/" onClick={() => document.getElementById("gallery-search")?.focus()}>Focus title search</Button>
      </Tooltip>
    </Specimen>
    {response && <output aria-label="Dialog result">{response}</output>}
  </>;
}

function SettingsSpecimen() {
  return <SettingsLayout label="Settings" sidebar={<>
    <NavItem href="#settings" icon={<Grid2X2 />}>Back to artifacts</NavItem>
    <SettingsNavGroup heading="Account">
      <NavItem href="#settings" aria-current="page">Sharing preferences</NavItem>
      <NavItem href="#settings">Publish tokens</NavItem>
    </SettingsNavGroup>
  </>}>
    <SettingsPage title="Sharing preferences" description="Applies to new documents."
      actions={<Button size="sm">My sites</Button>}>
      <SettingsStats items={[{ label: "Users", value: "214", note: "6 disabled" }, { label: "Sites", value: "3,482" }]} />
      <SettingsSection title="Inheritance">
        <ChoiceGroup aria-label="Inheritance" defaultValue="inherit">
          <ChoiceItem value="inherit" title="Inherit tenant settings" description="Use the tenant's defaults." />
          <ChoiceItem value="custom" title="Custom settings" description="Set your own defaults." />
        </ChoiceGroup>
      </SettingsSection>
      <SettingsSection title="Defaults" action={<Button size="sm" variant="ghost">Restore</Button>}
        description="Only new documents use these defaults.">
        <SettingsRows>
          <SettingsRow label="Who can open new documents" hint="Applied to new documents only">
            <Select defaultValue="org"><option value="org">Members of this organization</option><option>Private</option></Select>
          </SettingsRow>
          <SettingsRow label="Allow comments"><Switch defaultChecked /></SettingsRow>
          <SettingsRow label="Storage per account (bytes)" hint="0 = unlimited. Every version of every site counts."
            meta={<><Chip tone="success">console</Chip><span>5.0 GB</span><Button size="xs" variant="ghost">Use environment</Button></>}>
            <Input type="number" defaultValue={5368709120} />
          </SettingsRow>
          <SettingsItemSkeleton />
          <SettingsItem title="Laptop CLI" description="Created Nov 2">
            <SettingsControls><Button size="sm">Revoke token</Button></SettingsControls>
          </SettingsItem>
        </SettingsRows>
      </SettingsSection>
      <SettingsSection title="Members">
        <SettingsToolbar><SearchField aria-label="Search members" placeholder="Search members" /></SettingsToolbar>
        <SettingsRows><Table aria-label="Members">
          <thead><tr><th scope="col">Member</th><th scope="col">Role</th></tr></thead>
          <tbody><tr><th scope="row">Ana Ruiz</th><td>Tenant administrator</td></tr></tbody>
        </Table></SettingsRows>
        <SettingsRows><TableSkeleton label="Loading members" rows={2} columns={["Member", "Role"]} /></SettingsRows>
      </SettingsSection>
    </SettingsPage>
  </SettingsLayout>;
}

export function Gallery() {
  const [formatsFolded, setFormatsFolded] = useState(false);
  return <LucideProvider><TooltipProvider><ToastRegion><ConfirmProvider>
    <main className="gallery">
      <h1>Components</h1>
      <div className="gallery-columns">
        <Group title="Button">
          <Specimen>
            <Button variant="primary"><Upload aria-hidden="true" /> Upload</Button><Button>Secondary</Button>
            <Button variant="ghost">Ghost</Button><Button variant="danger">Delete</Button><Button disabled>Disabled</Button>
            <Button variant="glass" iconOnly aria-label="More"><MoreHorizontal aria-hidden="true" /></Button>
          </Specimen>
          <Specimen>
            <Button variant="primary" size="sm">Small</Button><Button size="xs">Extra small</Button>
            <Button variant="ghost" pressed size="sm"><Pin aria-hidden="true" /> Pinned</Button>
            <ButtonLink href="#artifacts" size="sm">Link button</ButtonLink>
            <Pressable className="gallery-pressable">Custom row</Pressable>
          </Specimen>
        </Group>
        <Group title="Fields"><Fields /></Group>
        <Group title="Selection and status"><Selection /></Group>
        <Group title="Feedback"><Feedback /></Group>
        <Group title="Overlays"><Overlays /></Group>
        <Group title="Empty state">
          <Panel><EmptyState title="No artifacts yet" heading="h3" icon={<Inbox size={20} />}
            actions={<Button variant="primary"><Upload aria-hidden="true" /> Upload</Button>}>
            Drop an HTML file, a build folder, a zip or a PDF anywhere on this page.
          </EmptyState></Panel>
        </Group>
        <Group title="Navigation and table">
          <Panel aria-label="Workspace">
            <nav aria-label="Workspace"><NavItem href="#artifacts" aria-current="page" icon={<Grid2X2 />}
              trailing={<Count>48</Count>}>Artifacts</NavItem>
              <NavGroup id="gallery-formats" heading="Format" folded={formatsFolded} onToggleFold={() => setFormatsFolded(value => !value)}>
                <NavButton current trailing={<Count>31</Count>}>Web pages</NavButton>
                <NavButton trailing={<Count>9</Count>}>Packages</NavButton>
              </NavGroup></nav>
            <Table id="artifacts" aria-label="Artifacts">
              <thead><tr><th scope="col">Site</th><th scope="col">Access</th><th scope="col">Versions</th></tr></thead>
              <tbody><tr><th scope="row">Q3 pricing review</th><td>Private</td><td>4</td></tr>
                <tr><th scope="row">Public field guide</th><td>Public</td><td>2</td></tr></tbody>
            </Table>
          </Panel>
        </Group>
        <Group title="Settings template"><SettingsSpecimen /></Group>
        <Group title="Card">
          <Card title="Q3 pricing review" href="#artifacts" selected leading={<Checkbox aria-label="Select Q3 pricing review" defaultChecked />} cover={<div className="gallery-cover" aria-hidden="true"><Tile size="lg" /></div>}
            meta={<><Avatar name="Sam Kim" decorative /><span>Web page · v4 · 2 hours ago</span></>}
            actions={<>
              <Button variant="glass" size="sm" iconOnly compactTouch aria-label="Card actions" data-touch><MoreHorizontal aria-hidden="true" /></Button>
              <Button variant="glass" size="sm" iconOnly compactTouch aria-label="Pin" data-persist><Pin size={14} aria-hidden="true" /></Button>
            </>} />
        </Group>
      </div>
    </main>
  </ConfirmProvider></ToastRegion></TooltipProvider></LucideProvider>;
}
