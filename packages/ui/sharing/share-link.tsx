import { ChevronDown, Copy, KeyRound, Link2, Lock, UserCheck, Users } from "lucide-react";
import { useId } from "react";
import { countText } from "@reslope/contracts/i18n";
import { accessAudiences } from "@reslope/contracts/sharing-policy";
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Segmented, useToast } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { opaque } from "../design/overlay";
import { disclosure, hint } from "./classes";
import { copyText } from "./copy-text";
import { accessAudience, canStopSharing, followsScope, listsEveryone, type AccessAudience, type Sharing } from "./share-model";
import { editsByLink, liftedByLink, type Ask } from "./share-question";

const icons = { private: Lock, tenant: Users, login: UserCheck, passcode: KeyRound, anyone: Link2 };
const setting = "flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1";

/** Who can open the link. Nothing changes here: every choice is a question that the dialog asks first. */
export default function ShareLink({ panel, link, onAsk }: Sharing & { onAsk: (ask: Ask) => void }) {
  const { t } = useUi(), words = useAudienceText(), toast = useToast(), id = useId();
  const audience = accessAudience(link?.policy ?? panel), Icon = icons[audience], name = words.label(audience);
  const options = accessAudiences(link?.organization?.canSelect || audience === "tenant", true);
  const everyone = audience === "anyone" ? false : listsEveryone(panel);
  const lifted = liftedByLink(panel, link);
  const listed = (link?.policy ?? panel).audience === "public";
  async function copyPasscode(passcode: string) {
    toast.add(await copyText(passcode) ? { title: t("Passcode copied"), type: "success" } : { title: t("Could not copy. Select the passcode and copy it.") });
  }
  return <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-4">
    <div className={cn("unified-audience", setting)}>
      <span id={id}>{t("Who can open the link")}</span>
      {link ? <Menu modal={false} align="end" className={cn("max-w-[min(--spacing(85),var(--available-width))]", opaque)} trigger={<Button variant="ghost" size="sm" className="-me-2 ms-auto max-w-full whitespace-normal wrap-anywhere" data-ask="audience" aria-label={t("Who can open the link: {level}", { level: name })}>
        <Icon size={16} aria-hidden="true" />{name}<ChevronDown size={14} aria-hidden="true" />
      </Button>}>
        <MenuRadioGroup value={audience} onValueChange={(to: AccessAudience) => { if (to !== audience) onAsk({ kind: "audience", to }); }}>
          {options.map(value => {
            const Mark = icons[value];
            return <MenuRadioItem key={value} value={value} icon={<Mark size={16} />} label={words.label(value)} description={words.hint(value)} closeOnClick />;
          })}
        </MenuRadioGroup>
      </Menu> : <b className="flex items-center gap-1.5 font-medium"><Icon size={16} aria-hidden="true" />{name}</b>}
    </div>
    <p className={hint}>{everyone ? t("Anyone can still open it, because the list of people includes everyone.") : words.hint(audience)}
      {everyone === undefined && <> {t("If the list of people includes everyone, anyone can still open it.")}</>}{listed && <> {t("The public list shows it too.")}</>}</p>
    {link && <>
      {followsScope(link) && <p className={hint}>{t(link.source === "folder" ? "This access comes from the collection “{name}”. A change here applies to this artifact only."
        : "This access comes from the shared library. A change here applies to this artifact only.", { name: link.sourceName ?? "" })}</p>}
      {audience === "passcode" && link.passcode && <div className={cn("unified-passcode", setting)}>
        <span>{t("Passcode")}</span>
        <span className="flex items-center gap-2">
          <span className="flex items-center rounded-lg bg-muted ps-2.5"><code className="font-mono select-all">{link.passcode}</code>
            <Button variant="ghost" size="sm" iconOnly aria-label={t("Copy passcode")} onClick={() => void copyPasscode(link.passcode!)}><Copy size={16} /></Button></span>
          <Button variant="ghost" size="sm" className="-me-2" data-ask="reset-passcode" onClick={() => onAsk({ kind: "reset-passcode" })}>{t("New passcode")}</Button>
        </span>
      </div>}
      {link.viewerAccess && audience !== "private" && audience !== "passcode" && <div className={setting} data-ask="viewers">
        <span>{t("They can")}</span>
        <Segmented aria-label={t("People who open the link can")} value={link.viewerAccess.effective}
          options={[{ value: "view", label: t("View") }, { value: "edit", label: t("Edit") }]} onValueChange={to => onAsk({ kind: "viewers", to: to as "view" | "edit" })} />
      </div>}
      {audience === "anyone" && editsByLink(audience, link) && <p className={hint}>{t("It can be edited by {people}.", { people: words.editors(audience) })}</p>}
      {lifted.length > 0 && <p className={hint}>{t(lifted.length === 1 ? "{name} can also edit, because the link lets them."
        : "{name} and others on the list can also edit, because the link lets them.", { name: words.subject(lifted[0]) })}</p>}
      {!link.policy.comments && <p className={hint}>{t("Comments are off.")}</p>}
      {link.links > 0 && <p className={cn(hint, "flex items-center gap-1.5")}><Link2 size={14} aria-hidden="true" className="flex-none" />{countText(t, link.links, "{n} separate link also opens this artifact.", "{n} separate links also open this artifact.")}{canStopSharing(link) && ` ${t(link.links === 1 ? "“Stop all sharing” ends it too." : "“Stop all sharing” ends them too.")}`}</p>}
      {link.follow && link.source === "manual" && <details>
        <summary className={cn(disclosure, hint, "justify-start")}>{t("More settings")}<ChevronDown size={14} aria-hidden="true" /></summary>
        <Button size="sm" className="mt-1" data-ask="follow" onClick={() => onAsk({ kind: "follow" })}>{t("Restore default sharing")}</Button>
      </details>}
    </>}
  </section>;
}
