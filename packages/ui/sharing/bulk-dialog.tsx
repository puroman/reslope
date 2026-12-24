import { useEffect, useId, useState } from "react";
import { Building2, ChevronDown, Globe, LockKeyhole, Minus, UserRoundCheck } from "lucide-react";
import { bulkSharingEffects, type BulkSharingChanges as Changes, type BulkSharingPreview as Preview } from "@reslope/contracts/bulk-sharing";
import { accessAudiences } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import { Button, Field, Input, Select } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { disclosure, errorText, fieldset, hint, list, radio, small, stack } from "./classes";
import { useAudienceText } from "./audience-text";
import Confirmation from "./bulk-confirmation";
import { accessAudience } from "./main-sharing-model";
import Dialog from "./sharing-dialog";
import { refusedWith } from "./sharing-request";

type Props = { slugs: string[]; onSaved(result: Preview): void; onClose(): void };
type Load = { current?: Preview; loading: boolean; error?: string };
const denied = "You cannot manage sharing for every selected site. Close this dialog and update your selection.";
const icons = { keep: Minus, private: LockKeyhole, tenant: Building2, login: UserRoundCheck, anyone: Globe };
const endpoint = "/api/v1/me/sharing/batch";

function problem(error: unknown, applying: boolean) {
  if (refusedWith(error, 403, 404)) return denied;
  if (refusedWith(error, 409)) return "Sharing settings changed. Refresh before applying your changes.";
  if (applying && ((error as { status?: number }).status ?? 500) >= 500)
    return "Could not confirm whether sharing was updated. Refresh current settings before trying again.";
  return "Sharing was not updated. Refresh current settings to try again.";
}

export default function BulkSharingDialog({ slugs, onSaved, onClose }: Props) {
  const { json, t } = useUi(), labels = useAudienceText(), group = useId();
  const [{ loading, current, error }, setLoad] = useState<Load>({ loading: true });
  const [reload, retry] = useState(0);
  const [draft, update] = useState<Changes>({});
  const [review, show] = useState<Preview | null>(null);

  useEffect(() => {
    let live = true;
    json<Preview>(endpoint, { method: "POST", body: { slugs, changes: {} } }).then(
      result => { if (live) setLoad({ current: result, loading: false }); },
      cause => {
        const error = refusedWith(cause, 403, 404) ? denied : "Could not load sharing settings. Refresh to try again.";
        if (live) setLoad(old => ({ ...old, error, loading: false }));
      });
    return () => { live = false; };
  }, [json, slugs, reload]);

  async function submit(confirmed: boolean) {
    const body = { slugs, changes: draft, expectedSnapshot: current?.snapshot };
    const send = (confirmation?: string) => json<Preview>(endpoint, { method: "POST", body: { ...body, confirmation } });
    let applying = false;
    try {
      const proposal = await send();
      if (!confirmed && draft.audience === "anyone") return show(proposal);
      applying = true;
      onSaved(await send(proposal.confirmation));
    } catch (cause) {
      show(null);
      setLoad({ current, loading: false, error: problem(cause, applying) });
    }
  }

  const locked = loading || !!error, keep = t("Keep current settings");
  const items = current?.items ?? [], policies = items.map(row => row.requestedPolicy ?? row.policy);
  const common = <T,>(values: T[], label: (value: T) => string) =>
    new Set(values).size === 1 ? label(values[0]) : t("Settings differ across selected sites");
  const { anyone, detach, unlist } = bulkSharingEffects(items, draft);
  function option(value: keyof typeof icons) {
    const Icon = icons[value], id = group + "-" + value, selected = value === (draft.audience ?? "keep");
    const hint = value === "keep" ? common(policies.map(accessAudience), labels.label)
      : value === "tenant" ? t("Sign in with an account in each site’s organization.") : labels.hint(value);
    return <div className="border-border not-first:border-t" key={value}>
      <label htmlFor={id} className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3 hover:bg-accent has-disabled:cursor-not-allowed has-disabled:opacity-64">
        <Icon aria-hidden="true" size={16} className="flex-none text-(--color-text-secondary)" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="font-medium">{value === "keep" ? keep : labels.label(value)}</span>
          <span id={id + "-hint"} className={small}>{hint}</span>
        </span>
        <Input type="radio" className={radio} name={group + "-audience"} id={id} checked={selected} value={value} aria-describedby={id + "-hint"}
          onChange={() => update(old => ({ comments: old.comments, audience: value === "keep" ? undefined : value }))} />
      </label>
    </div>;
  }
  function refresh() { setLoad(old => ({ ...old, loading: true })); retry(n => n + 1); }
  const unchanged = draft.comments === undefined && draft.audience === undefined;
  return <>
    <Dialog onClose={onClose} disabled={locked || unchanged} onSubmit={() => submit(false)}
      title={countText(t, slugs.length, "Share {n} site", "Share {n} sites")} description={t("Your changes will apply to all selected sites.")}
      confirmLabel={countText(t, slugs.length, "Apply to {n} site", "Apply to {n} sites")}>
      {error && <div role="alert" className="grid justify-items-start gap-2"><p className={errorText}>{t(error)}</p>
        <Button disabled={loading} size="sm" onClick={error === denied ? onClose : refresh}>{t(error === denied ? "Close and update selection" : "Refresh current settings")}</Button>
      </div>}
      {loading && <p className={hint} role="status">{t("Loading sharing settings")}</p>}
      {current && <section className={cn("sharing-section gap-3 wrap-anywhere", stack)}>
        <details className="bulk-sharing-selection min-w-0"><summary className={disclosure}>{t("View selected sites")}<ChevronDown size={14} aria-hidden="true" /></summary>
          <ul className={list}>{items.map(item => <li key={item.slug} className="flex justify-between gap-2"><span className="min-w-0">{item.title}</span><small className={cn(small, "flex-none")}>{labels.label(accessAudience(item.policy))}</small></li>)}</ul>
        </details>
        <fieldset disabled={locked} className={cn("sharing-audiences", fieldset)}>
          <legend className="mb-2 p-0 font-medium">{t("Who can access through each site's link")}</legend>
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">{option("keep")}{accessAudiences(current.canSelectOrganization).map(key => key !== "passcode" && option(key))}</div>
        </fieldset>
        <Field label={t("Allow comments")}>
          <Select disabled={locked} value={String(draft.comments ?? "keep")} onChange={({ target: { value } }) =>
            update(old => ({ ...old, comments: value === "keep" ? undefined : value === "true" }))}>
            <option value="keep">{keep} — {common(policies.map(p => p.comments), enabled => t(enabled ? "On" : "Off"))}</option>
            <option value="true">{t("On")}</option><option value="false">{t("Off")}</option>
          </Select>
        </Field>
        <div aria-live="polite" className="grid gap-2 empty:hidden [&>p]:m-0 [&>p]:text-(--color-text-secondary)">
          {anyone > 0 && <p>{countText(t, anyone, "Anyone with the link can access this site without signing in.", "Anyone with a link can access these {n} sites without signing in.")}</p>}
          {detach > 0 && <p>{countText(t, detach, "One site will use custom settings and stop following folder or all-sites sharing settings.", "{n} sites will use custom settings and stop following folder or all-sites sharing settings.")}</p>}
          {unlist > 0 && <p>{countText(t, unlist, "One site will also be removed from Discover.", "{n} sites will also be removed from Discover.")}</p>}
          {draft.audience === "private" && <p>{t("Existing members and independent sharing links keep their access.")}</p>}
          {draft.audience === "anyone" && <p>{t("You will confirm access and choose whether to list sites in Discover in the next step.")}</p>}
        </div>
      </section>}
    </Dialog>
    {review && <Confirmation items={review.items} onClose={() => show(null)} onSubmit={() => submit(true)}
      listInDiscover={draft.listInDiscover} onListingChange={listInDiscover => update(old => ({ ...old, listInDiscover }))} />}
  </>;
}
