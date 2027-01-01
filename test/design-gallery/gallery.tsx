import { AlertCircle, File, Globe, Grid2X2, Hash, Heart, Inbox, Info, List, MoreHorizontal, Pin, Table2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Avatar, Banner, Button, ButtonLink, Card, Checkbox, Chip, ConfirmProvider, Count, Dialog,
  Dot, EmptyState, Field, FocusCard, Hint, InlineMenu, Input, Kbd, Label, LucideProvider, Menu, MenuCheckboxItem,
  MenuGroup, MenuItem, MenuLinkItem, MenuRadioGroup, MenuRadioItem, NavButton, NavGroup, NavItem, NativeDialog, NativePopover, Popover, PopoverClose, Pressable,
  Progress, SearchField, Segmented, Select, Separator, SettingsItem, SettingsItemSkeleton, SettingsRows,
  Skeleton, Submenu, Switch, Tab, TabList, Tabs, Textarea, Tile, ToastRegion, Tooltip, TooltipProvider,
  Waiting, panelSurface, useConfirm, useToast,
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
    <SearchField quiet aria-label="Search the sidebar" placeholder="Search" shortcut="/" />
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
    <Waiting rows={1} picture />
    <Specimen>
      <Button onClick={() => add({ title: "Link copied", type: "success" })}>Show toast</Button>
      <Button onClick={() => add({ id: "move", title: "Moved to Launch", type: "success",
        actionProps: { children: "Undo", onClick: () => close("move") } })}>Show undo toast</Button>
    </Specimen>
  </div>;
}

function Overlays() {
  const [audience, setAudience] = useState("private"), [tags, setTags] = useState(["report"]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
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
      <Button onClick={() => dialog.current?.showModal()}>Native dialog</Button>
      <NativeDialog ref={dialog} aria-label="Preview" className="gallery-native">
        <strong>Preview</strong>
        <Button onClick={() => dialog.current?.close()}>Done</Button>
      </NativeDialog>
      <Button popoverTarget="gallery-details">Native popover</Button>
      <NativePopover id="gallery-details" className="gallery-native">Updated 2 hours ago</NativePopover>
      <InlineMenu trigger={<Button>Inline menu</Button>} container={container}>
        <MenuGroup label="Workspace"><MenuLinkItem href="#artifacts" label="Artifacts" icon={<File />} /></MenuGroup>
      </InlineMenu>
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
      <Menu trigger={<Button>Filter menu</Button>}>
        <MenuCheckboxItem label="Yours" icon={<File />} defaultChecked closeOnClick={false} />
        <Submenu label="Tags" icon={<Hash />}>
          {["report", "project:alpha"].map(tag => <MenuCheckboxItem key={tag} label={tag} checked={tags.includes(tag)}
            onCheckedChange={on => setTags(on ? [...tags, tag] : tags.filter(each => each !== tag))} />)}
        </Submenu>
      </Menu>
      <Popover trigger={<Button>Display popover</Button>} label="Display">
        <Field label="Sort"><Select><option>Recently updated</option><option>Title A–Z</option></Select></Field>
        <PopoverClose render={<Button size="sm" />}>Done</PopoverClose>
      </Popover>
      <Tooltip label="More actions"><Button variant="glass" iconOnly aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></Tooltip>
      <Tooltip label="Focus title search" shortcut="/">
        <Button variant="ghost" aria-keyshortcuts="/" onClick={() => document.getElementById("gallery-search")?.focus()}>Focus title search</Button>
      </Tooltip>
    </Specimen>
    <div ref={setContainer} className="gallery-inline" />
    {response && <output aria-label="Dialog result">{response}</output>}
  </>;
}

function SettingsSpecimen() {
  return <SettingsRows>
    <SettingsItemSkeleton />
    <SettingsItem inline title="Allow comments"><Switch aria-label="Allow comments" defaultChecked /></SettingsItem>
    <SettingsItem title="Laptop CLI" description="Created Nov 2"><Button size="sm">Revoke token</Button></SettingsItem>
  </SettingsRows>;
}

/** A panel is light or dark as the artifact below it is, whatever the theme. */
function OverArtifact() {
  const [tone, setTone] = useState("light");
  useEffect(() => {
    document.documentElement.dataset.canvasTone = tone;
    return () => { delete document.documentElement.dataset.canvasTone; };
  }, [tone]);
  return <>
    <Segmented aria-label="Artifact" value={tone} onValueChange={setTone} options={[{ value: "light", label: "Light artifact" }, { value: "dark", label: "Dark artifact" }]} />
    <div className="gallery-artifact" data-tone={tone}>
      <div data-on-canvas className={`gallery-panel ${panelSurface}`}>
        <strong>Comments</strong>
        <span className="text-muted-foreground">Sam Kim, 2 hours ago</span>
        <Button variant="ghost" size="sm"><Heart aria-hidden="true" /> Like</Button>
      </div>
    </div>
  </>;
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
          <EmptyState title="No artifacts yet" heading="h3" icon={<Inbox size={20} />}
            actions={<Button variant="primary"><Upload aria-hidden="true" /> Upload</Button>}>
            Drop an HTML file, a build folder, a zip or a PDF anywhere on this page.
          </EmptyState>
        </Group>
        <Group title="Navigation">
          <nav aria-label="Workspace"><NavItem href="#artifacts" aria-current="page" icon={<Grid2X2 />}
            trailing={<Count>48</Count>}>Artifacts</NavItem>
            <NavGroup id="gallery-formats" heading="Format" folded={formatsFolded} onToggleFold={() => setFormatsFolded(value => !value)}>
              <NavButton current trailing={<Count>31</Count>}>Web pages</NavButton>
              <NavButton trailing={<Count>9</Count>}>Packages</NavButton>
            </NavGroup></nav>
        </Group>
        <Group title="Settings rows"><SettingsSpecimen /></Group>
        <Group title="Panel over an artifact"><OverArtifact /></Group>
        <Group title="Focus card">
          <FocusCard title="Access denied" description="Sign in with a different account.">
            <ButtonLink href="#home" variant="primary">Back to home</ButtonLink>
          </FocusCard>
        </Group>
        <Group title="Card">
          <Card title="Launch" href="#collection" cover={<div className="gallery-cover" aria-hidden="true"><Tile size="lg" /></div>} behind={[<div key="next" />, <div key="last" />]} meta={<span>3 artifacts</span>} />
          {(["grid", "list"] as const).map(layout => <Card key={layout} layout={layout} title="Q3 pricing review" href="#artifacts" cover={<div className="gallery-cover" aria-hidden="true"><Tile size="lg" /></div>}
            meta={<span>You · 2 hours ago</span>}
            actions={<Button variant="ghost" size="sm" iconOnly compactTouch aria-label="Card actions"><MoreHorizontal aria-hidden="true" /></Button>} />)}
        </Group>
      </div>
    </main>
  </ConfirmProvider></ToastRegion></TooltipProvider></LucideProvider>;
}
