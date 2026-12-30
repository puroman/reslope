import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Palette, RotateCw } from "lucide-react";
import { artworkNames, coverDesign, coverNames, coverTypes, type ArtworkName, type CoverType, type Illustration } from "@reslope/contracts/covers";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import { Banner, Button, Dialog, Field, Hint, Input, Pressable, Select, Textarea, useConfirm } from "@reslope/ui/design";
import Cover, { ArtworkSample } from "@reslope/ui/feed/artifact-cover";
import { useUi } from "@reslope/ui/runtime";
import { readJacket, saveJacket, type Jacket } from "./cover-edit";

const pictures: Record<ArtworkName, string> = {
  wetland: "Wetland", blossom: "Blossom", reef: "Coral reef", astronomy: "Night sky",
  mountain: "Mountain", city: "City", sailing: "Sailboat", sound: "Sound", circuit: "Circuit",
  books: "Books", transit: "Transit", navigation: "Compass", writing: "Writing", team: "Team",
  calendar: "Calendar", code: "Code", finance: "Money", camera: "Camera", coffee: "Coffee", abstract: "Abstract",
};

function readCard(value: string) {
  try { return illustrationSchema.safeParse(JSON.parse(value)).data; } catch { return; }
}

function Swatch({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
  return <div className="relative flex min-h-12 items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 hover:border-foreground/64 focus-within:outline-2 focus-within:outline-ring">
    <svg className="size-7 shrink-0" aria-hidden="true" viewBox="0 0 32 32">
      <circle cx="16" cy="16" r="15" fill={value} stroke="currentColor" strokeOpacity=".16" />
    </svg>
    <div className="grid">
      <span className="text-sm font-medium">{name}</span>
      <Hint>{value.toUpperCase()}</Hint>
    </div>
    <Input type="color" className="absolute inset-0 h-full cursor-pointer opacity-0 sm:h-full" value={value}
      aria-label={name} onChange={event => onChange(event.target.value)} />
  </div>;
}

function Controls({ view, card, onChange, onImport }: {
  view: Jacket; card: Illustration; onChange: (value: Illustration) => void; onImport: (pending: boolean) => void;
}) {
  const { t } = useUi();
  const [source, setSource] = useState<string>();
  const title = card.headline || view.title;
  const { colors } = coverDesign({ ...card, headline: title }, view.slug);
  const [original, setOriginal] = useState(view.card);
  const [choosing, setChoosing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useId();
  const drawn = Array.isArray(card.artwork);
  const data = !!card.series || !!card.facts && card.template !== "recipe";
  const custom = !!original && (Array.isArray(original.artwork) || original.series || (original.facts && original.template !== "recipe"));
  const current = drawn || data ? "saved" : typeof card.artwork === "string" ? card.artwork : "";
  const savedTitle = Array.isArray(original?.artwork) ? t("Custom drawing") : t("Saved design");
  const picture = current === "saved" ? savedTitle : current ? t(pictures[current]) : t("Automatic");
  function setPicture(choice: ArtworkName | "saved" | "") {
    setChoosing(false);
    trigger.current?.focus();
    if (choice === "saved" && original) {
      const { template, artwork, facts, series, done } = original;
      onChange({ ...card, template, artwork, facts, series, done });
    } else {
      onChange({ ...card, artwork: choice && choice !== "saved" ? choice : undefined,
        facts: card.template === "recipe" ? card.facts : undefined, series: undefined, done: undefined });
    }
  }
  function redraw() {
    const edition = card.edition === undefined ? Math.floor(Math.random() * 65536) : (card.edition + 1) % 65536;
    onChange({ ...card, colors, edition });
  }
  function recolor() {
    const edition = Math.floor(Math.random() * 65536);
    const print = coverDesign({ ...card, headline: title, colors: undefined, edition });
    onChange({ ...card, colors: print.colors });
  }
  const imported = source !== undefined ? readCard(source) : undefined;
  return <>
    <div className="mx-auto aspect-[8/5] w-full max-w-72">
      <Cover site={{ slug: view.slug, title, kind: view.kind, updatedAt: 0, description: view.description, illustration: card }} />
    </div>
    <div className="flex flex-wrap justify-center gap-2">
      <Button variant="secondary" onClick={recolor}><Palette />{t("New colors")}</Button>
      {!drawn && !data && <Button variant="secondary" onClick={redraw}><RotateCw />{t("Redraw")}</Button>}
    </div>
    <div className="grid grid-cols-2 gap-3">
      <Swatch name={t("Paper")} value={colors.paper} onChange={paper => onChange({ ...card, colors: { ...colors, paper } })} />
      <Swatch name={t("Accent")} value={colors.accent} onChange={accent => onChange({ ...card, colors: { ...colors, accent } })} />
      <Field label={t("Shape")}>
        <Select className="ps-2 pe-7 text-sm" value={card.template} disabled={!!card.series || !!card.facts}
          onChange={event => onChange({ ...card, template: event.target.value as CoverType })}>
          {coverTypes.map(name => <option key={name} value={name}>{t(coverNames[name])}</option>)}
        </Select>
      </Field>
      <Field id={picker} label={t("Artwork")}>
        <Button id={picker} ref={trigger} aria-expanded={choosing} aria-describedby={picker + "-name"}
          className="w-full min-w-0 justify-between px-2 text-sm" onClick={() => setChoosing(!choosing)}>
          <span className="truncate" id={picker + "-name"}>{picture}</span><ChevronDown aria-hidden="true" />
        </Button>
      </Field>
      {choosing && <div className="col-span-2 grid grid-cols-3 gap-1.5 sm:grid-cols-4" role="group" aria-label={t("Choose artwork")}>
        <div className="col-span-full flex flex-wrap gap-2">
          <Button size="sm" pressed={current === ""} onClick={() => setPicture("")}>{t("Automatic")}</Button>
          {custom && <Button size="sm" pressed={current === "saved"} onClick={() => setPicture("saved")}>{savedTitle}</Button>}
        </div>
        {artworkNames.map(name => <Pressable key={name} aria-pressed={current === name} onClick={() => setPicture(name)}
          className="grid gap-1 rounded-lg border border-transparent p-1 text-center hover:bg-muted aria-pressed:border-ring">
          <ArtworkSample subject={name} colors={card.colors} edition={card.edition} slug={view.slug} />
          <span className="text-xs font-medium">{t(pictures[name])}</span>
        </Pressable>)}
      </div>}
      <Field label={t("Headline")}>
        <Input maxLength={90} placeholder={view.title} value={card.headline ?? ""} onChange={event => onChange({ ...card, headline: event.target.value || undefined })} />
      </Field>
      <Field label={t("Footer")}>
        <Input maxLength={220} placeholder={(card.useDescription && view.description) || t(coverNames[card.template])}
          disabled={card.template === "recipe" && !!card.facts} value={card.summary ?? ""} onChange={event => onChange({
            ...card, summary: event.target.value || undefined, useDescription: event.target.value ? undefined : view.initial.useDescription,
          })} />
      </Field>
    </div>
    {data && <Hint>{t("Choosing a picture replaces the data graphic on this cover. The artifact stays unchanged.")}</Hint>}
    <div className="grid gap-2">
      <Button variant="ghost" onClick={() => { setChoosing(false); onImport(source === undefined); setSource(source === undefined ? "" : undefined); }} aria-expanded={source !== undefined}>
        {source === undefined ? t("Paste a cover from an agent") : t("Close import")}
      </Button>
      {source !== undefined && <>
        <Field label={t("Card JSON")} hint={source.trim() && !imported ? t("Use a valid illustrated cover with a shape and optional drawing.") : undefined}>
          <Textarea code maxLength={12000} value={source} onChange={event => setSource(event.target.value)} />
        </Field>
        <Button variant="secondary" disabled={!imported} onClick={() => { if (imported) { setOriginal(imported); onChange(imported); setSource(undefined); onImport(false); } }}>{t("Preview this cover")}</Button>
      </>}
    </div>
  </>;
}

export function CoverEditor({ slug, anchor, onClose, onSaved }: {
  slug: string; anchor: HTMLElement; onClose: () => void; onSaved: () => void;
}) {
  const { t, request } = useUi();
  const { confirm } = useConfirm();
  const [round, reload] = useState(0);
  const [importing, setImporting] = useState(false);
  const [view, setView] = useState<Jacket>(), [card, setCard] = useState<Illustration>();
  const [open, setOpen] = useState(true), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(""), [stale, setStale] = useState(false);
  const finalFocus = useRef(anchor);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
    void readJacket(request, slug, signal).then(info => {
      if (controller.signal.aborted) return;
      if (!info) return setProblem(t("You can only change the cover of a current page or app you can rename."));
      setView(info);
      setCard(info.initial);
    }, () => {
      if (!controller.signal.aborted) setProblem(t("Could not load the cover."));
    });
    return () => controller.abort();
  }, [request, slug, round, t]);
  function again() {
    setView(undefined); setCard(undefined); setProblem(""); setStale(false);
    reload(value => value + 1);
  }
  const next = illustrationSchema.safeParse(card).data;
  async function save(automatic: boolean) {
    if (!view || !next || busy || stale || importing) return;
    if (automatic && !await confirm({
      title: t("Remove this cover?"), description: t("Everyone will see the automatic preview again."),
      confirmLabel: t("Remove cover"), danger: true,
    })) return;
    if (!automatic && view.replace && !await confirm({
      title: t("Replace the existing preview?"), description: t("The custom preview will be replaced for everyone. The artifact stays unchanged."),
      confirmLabel: t("Replace preview"), danger: true,
    })) return;
    setBusy(true);
    try {
      await saveJacket(request, view, automatic ? null : next);
      setOpen(false);
      onSaved();
    } catch (error) {
      const changed = (error as { status?: number }).status === 409;
      setStale(changed);
      setProblem(changed ? t("Someone changed the artifact or its cover. Reload before editing it again.") : t("Could not save the cover. Check your access and try again."));
      setBusy(false);
    }
  }
  return <Dialog open={open} title={t("Edit cover")} finalFocus={finalFocus} closeDisabled={busy} initialFocus={false}
    onOpenChange={shown => { if (!busy) setOpen(shown); }} onOpenChangeComplete={shown => { if (!shown) onClose(); }}
    footer={<>
      {view?.card && !stale && !importing && <Button variant="ghost" className="me-auto" disabled={busy} onClick={() => void save(true)}>{t("Remove cover")}</Button>}
      <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      {stale || (problem && !view) ? <Button variant="primary" onClick={again}>{t("Reload cover")}</Button>
        : <Button variant="primary" disabled={!next || busy || importing} busy={busy} onClick={() => void save(false)}>{t("Save cover")}</Button>}
    </>}>
    {view && card ? <>
      <fieldset disabled={busy || stale} className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <Controls view={view} card={card} onChange={setCard} onImport={setImporting} />
      </fieldset>
      <Hint>{t("Everyone who can open this version can see its cover. Use details they may read.")}</Hint>
      {!next && <Banner tone="danger" announce="assertive">{t("Check the headline and footer. Clear a field to use the default.")}</Banner>}
    </> : !problem && <div role="status">{t("Loading cover…")}</div>}
    {problem && <Banner tone="danger" announce="assertive">{problem}</Banner>}
  </Dialog>;
}
