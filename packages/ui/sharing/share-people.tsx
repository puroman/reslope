import { ChevronDown, Loader2, UserPlus } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { ShareBinding, ShareMemberResult, SharePerson, ShareRole } from "@reslope/contracts/share-panel";
import { Avatar, Banner, Button, Input, Menu, MenuItem, MenuRadioGroup, MenuRadioItem, Separator, useToast } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { useAudienceText } from "./audience-text";
import { opaque, small } from "./classes";
import { roleLabel, roleVerb, strongerAccess, writeShareBinding, type Sharing } from "./share-model";
import type { SharingController } from "./use-sharing";
import { isEmailLike, MIN_SEARCH_CHARS, useMemberSearch } from "./use-member-search";

const row = "unified-member flex min-h-11 w-full items-center gap-2.5 text-start";
const note = cn("flex min-h-11 flex-wrap items-center gap-2 wrap-anywhere", small);
type Change = Pick<ShareBinding, "subject" | "person" | "access"> & { current: ShareBinding | null; role: ShareRole | null; name: string };

/** The people with access, one role each. The same list shows who was found while a name is typed. */
export default function SharePeople({ panel, controller, searchRef, onStart }: {
  panel: Sharing["panel"];
  controller: SharingController;
  searchRef: RefObject<HTMLInputElement | null>;
  onStart: () => void;
}) {
  const { t, emailDomains } = useUi(), words = useAudienceText();
  const toast = useToast(), listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState<Change | null>(null);
  const { hits, searching, failed: searchFailed, retry } = useMemberSearch(query, controller.search);
  const { owner, viewerId } = panel;
  const term = query.trim(), finding = panel.canManageMembers && term !== "";
  const selected = Math.min(active, hits.length - 1), saving = controller.status === "saving";
  const nameOf = (person: SharePerson) => words.subject({ person, subject: { type: "user" }, subjectName: null });

  function remainingAccess(access: Change["access"]) {
    if (access?.inheritedRole) return t("They still have access ({access}).", { access: t(roleLabel[access.inheritedRole]) });
    if (access?.opensMainLink) return t("They can still view through the link.");
    return t(!access || panel.audience === "passcode" ? "Other ways of accessing this artifact may still apply." : "They no longer have access through this grant.");
  }
  async function apply(change: Change, undo = false) {
    const { current, role, name, subject } = change;
    if (controller.isWriting() || (current?.roleId ?? null) === role) return;
    onStart();
    setFailed(null);
    try {
      const saved = await controller.write(request => writeShareBinding(request, panel.siteId, subject, current, role), [404, 409]);
      if (!current) setQuery("");
      if (!current || !role) searchRef.current?.focus({ preventScroll: true });
      if (undo) { toast.add({ title: t("Undone. Access is back as it was."), type: "success" }); return; }
      // Someone else may have added the same person meanwhile, so an Undo here could take their grant away.
      const notice = toast.add({
        type: "success", timeout: 6000,
        title: role ? t("{name} can {role}. Link access unchanged.", { name, role: t(roleVerb[role]) })
          : t("Removed access for {name}. {remaining}", { name, remaining: remainingAccess(change.access) }),
        actionProps: !current ? undefined : { children: t("Undo"), onClick: () => {
          if (controller.isWriting()) return;
          toast.close(notice);
          void apply({ ...change, current: saved || null, role: current.roleId }, true);
        } },
      });
    } catch { setFailed(change); }
  }
  const add = ({ person, access }: ShareMemberResult) =>
    void apply({ current: null, subject: { type: "user", id: person.id }, role: "viewer", name: nameOf(person), person, access });
  function chooseWithKeys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !finding || !hits.length) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step && event.key !== "Enter") return;
    event.preventDefault();
    if (!step) {
      const hit = hits[selected];
      // Enter only adds. It never changes a role that someone already has.
      if (!hit.binding && !hit.access.inheritedRole && hit.person.id !== owner?.id) add(hit);
      return;
    }
    const next = (selected + step + hits.length) % hits.length;
    setActive(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
  }

  const identity = (person: SharePerson | null, name: string, detail: string | null) => <>
    <Avatar name={name} participantId={person?.id} src={person?.avatarUrl} size="md" decorative />
    <span className="grid min-w-0 flex-1 wrap-anywhere"><b className="font-medium">{name}{person && person.id === viewerId && t(" (you)")}</b>{detail && <small className={small}>{detail}</small>}</span>
  </>;
  function withRole(binding: ShareBinding) {
    const { subject, person, access, roleId } = binding, name = words.subject(binding), stronger = strongerAccess(roleId, access);
    const change = (role: ShareRole | null) => void apply({ current: binding, subject, role, name, person, access });
    return <>
      {identity(person, name, stronger ? t("{effective} · direct: {role}", { effective: t(roleLabel[stronger]), role: t(roleVerb[roleId]) }) : person?.email ?? null)}
      {!binding.canEdit ? <span className={cn("flex-none", small)}>{t(roleLabel[roleId])}</span>
        : <Menu modal={false} align="end" className={opaque} trigger={<Button variant="ghost" size="sm" className="-me-2" aria-label={t("Access for {name}", { name })}>
          {t(roleLabel[roleId])}<ChevronDown size={14} aria-hidden="true" />
        </Button>}>
          <MenuRadioGroup value={roleId} onValueChange={change}>
            {(["viewer", "commenter"] as const).map(role => <MenuRadioItem key={role} value={role} label={t(roleLabel[role])} closeOnClick />)}
            <MenuRadioItem value="editor" label={t("Can edit")} description={t("Also shares it and restores versions.")} closeOnClick />
            {panel.canManageAdmins && subject.type !== "everyone" && <MenuRadioItem value="site-admin" label={t("Can manage")} description={t("Also reads comments on separate links.")} closeOnClick />}
          </MenuRadioGroup>
          <Separator />
          <MenuItem label={t("Remove")} tone="danger" onClick={() => change(null)} />
        </Menu>}
    </>;
  }
  function found(hit: ShareMemberResult) {
    const { person, binding, access } = hit, name = nameOf(person);
    if (binding) return withRole({ ...binding, access });
    if (person.id === owner?.id) return <>{identity(person, name, person.email)}<span className={cn("flex-none", small)}>{t("Owner")}</span></>;
    const already = access.inheritedRole ? t(roleLabel[access.inheritedRole]) : access.opensMainLink && t("views via link");
    return <Button variant="menu" className="min-h-11 gap-2.5 px-0 hover:bg-transparent sm:min-h-11" disabled={saving}
      aria-label={t("Add {name}", { name })} onClick={() => add(hit)}>
      {identity(person, name, [person.email, already].filter(Boolean).join(" · "))}
    </Button>;
  }
  function nothingFound() {
    if (searchFailed) return <>{t("Could not search workspace members.")}<Button variant="ghost" size="sm" onClick={retry}>{t("Try again")}</Button></>;
    if (isEmailLike(term) && emailDomains.length > 0 && !emailDomains.includes(term.split("@")[1].toLowerCase()))
      return t("{email} is outside the workspace and can't be added here.", { email: term });
    return term.length < MIN_SEARCH_CHARS ? t("Type at least {n} characters.", { n: MIN_SEARCH_CHARS }) : t("No matching members. Try a name or a full email.");
  }

  useEffect(() => {
    // The keyboard starts in the search field on a wide screen. A phone would open its keyboard over the dialog.
    const now = document.activeElement;
    if (window.matchMedia("(min-width: 721px)").matches && (now === document.body || now?.matches(".unified-share, .unified-share .ds-dialog-head *")))
      searchRef.current?.focus({ preventScroll: true });
  }, [searchRef]);

  return <div className="grid min-w-0 gap-3">
    {panel.canManageMembers && <div className="unified-search relative flex items-center">
      <UserPlus size={16} className="pointer-events-none absolute start-3 text-muted-foreground" aria-hidden="true" />
      <Input ref={searchRef} type="search" className="h-10 w-full ps-9 sm:h-10" value={query} readOnly={saving} autoComplete="off" aria-controls={listId}
        aria-label={t("Add people by name or email")} placeholder={t("Add people by name or email")} onKeyDown={chooseWithKeys}
        onChange={event => { setQuery(event.target.value); setActive(0); setFailed(null); }} />
    </div>}
    {failed && <Banner tone="danger" announce="assertive" actions={<Button size="sm" disabled={saving} onClick={() => void apply(failed)}>{t("Try again")}</Button>}>
      {t("Could not change access for {name}.", { name: failed.name })}
    </Banner>}
    <ul id={listId} aria-label={t(finding ? "Workspace members" : "People with access")} className="unified-members m-0 grid list-none p-0" aria-busy={saving || searching}>
      {finding ? <>
        {hits.map((hit, index) => <li key={hit.person.id} id={`${listId}-${index}`} data-active={index === selected || undefined}
          className={cn(!hit.binding && "hover:bg-accent", row, "unified-result -mx-2 w-auto rounded-lg px-2 data-active:bg-accent")}>{found(hit)}</li>)}
        {hits.length > 0 ? null : searching ? <li className={note} role="status"><Loader2 size={14} className="spin" aria-hidden="true" />{t("Searching workspace members…")}</li>
          : <li className={note}>{nothingFound()}</li>}
      </> : <>
        {owner && <li className={row}>{identity(owner, nameOf(owner), owner.email)}<span className={cn("flex-none", small)}>{t("Owner")}</span></li>}
        {panel.bindings.map(binding => <li key={binding.id} className={row}>{withRole(binding)}</li>)}
      </>}
    </ul>
    {!finding && panel.nextCursor && <Button size="sm" className="justify-self-start" disabled={saving} onClick={() => void controller.load(1)}>{t("Load more")}</Button>}
  </div>;
}
