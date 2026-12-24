import { ChevronDown, Loader2, LogIn, ShieldCheck } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { ShareBinding, ShareMemberResult, SharePanelData, SharePerson, ShareRole } from "@reslope/contracts/share-panel";
import { Avatar, Banner, Button, ButtonLink, Count, Kbd, Menu, MenuGroup, MenuItem, MenuRadioGroup, MenuRadioItem, SearchField, Separator, useToast } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { sectionHeading, small } from "./classes";
import { isEmailLike, MIN_SEARCH_CHARS } from "./share-model";
import { refusedWith } from "./sharing-request";
import { roleLabel, roleVerb, strongerAccess, writeShareBinding } from "./unified-share-model";
import { useMemberSearch } from "./use-member-search";

const member = "unified-member flex min-h-13 items-center gap-2 rounded-lg px-2 py-1 data-active:bg-accent motion-safe:data-flash:animate-highlight sm:min-h-10";
const note = cn("flex flex-wrap items-center gap-2 p-2 wrap-anywhere", small);
const roleText = cn("flex-none", small);

type Origin = "roster" | "search" | "undo";
type Change = Pick<ShareBinding, "subject" | "person" | "access"> & { current: ShareBinding | null; role: ShareRole | null; name: string };

function Identity({ person, name, detail, isViewer }: { person: SharePerson | null; name: string; detail: string | null; isViewer: boolean }) {
  const { t } = useUi();
  return <>
    <Avatar name={name} participantId={person?.id} src={person?.avatarUrl} size="md" decorative />
    <span className="grid min-w-0 flex-1 wrap-anywhere"><b className="font-medium">{name}{isViewer && t(" (you)")}</b>{detail && <small className={small}>{detail}</small>}</span>
  </>;
}

export default function SharePeople({ panel, enabled, request, searchRef, search, onBusy, onChange, onReload, onMore, onIndependentLink }: {
  panel: SharePanelData;
  enabled: boolean;
  request: typeof fetch;
  searchRef: RefObject<HTMLInputElement | null>;
  search: (term: string, signal: AbortSignal) => Promise<ShareMemberResult[]>;
  onBusy: (busy: boolean) => void;
  onChange: (before: ShareBinding | null, after: ShareBinding | null) => void;
  onReload: () => void;
  onMore: () => void;
  onIndependentLink?: () => void;
}) {
  const { t, emailDomains, path } = useUi();
  const toast = useToast(), listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState("");
  const [failure, setFailure] = useState<{ change: Change; origin: Origin; conflict: boolean } | null>(null);
  const running = useRef(false);
  const { hits, searching, failed, retry } = useMemberSearch(query, search);
  const { owner, viewerId } = panel;
  const term = query.trim(), finding = panel.canManageMembers && term !== "";
  const selected = Math.min(active, hits.length - 1), blocked = busy || !enabled;
  const nameOf = (person: SharePerson) => person.name || person.email || t("Workspace member");
  const loginHref = () => path(`/api/auth/login?return_to=${encodeURIComponent(path(window.location.pathname + window.location.search))}`);

  function subjectName({ person, subject, subjectName: known }: ShareBinding) {
    if (person) return nameOf(person);
    if (subject.type === "everyone") return t("Anyone, even without signing in");
    return known || t(subject.type === "tenant" ? "All members of this workspace" : "Workspace member");
  }
  function remainingAccess(access: Change["access"]) {
    if (access?.inheritedRole) return t("They still have access ({access}).", { access: t(roleLabel[access.inheritedRole]) });
    if (access?.opensMainLink) return t("They can still view through the link.");
    return t(!access || panel.audience === "passcode" ? "Other ways of accessing this artifact may still apply." : "They no longer have access through this grant.");
  }
  async function apply(change: Change, origin: Origin) {
    const { current, role, name, subject, person, access } = change;
    if (running.current || !enabled || (current?.roleId ?? null) === role) return;
    const setRunning = (value: boolean) => { running.current = value; setBusy(value); onBusy(value); };
    setRunning(true);
    setFailure(null);
    try {
      const saved = await writeShareBinding(request, panel.siteId, subject, current, role);
      const result = saved && { ...saved, canEdit: true, subjectName: name, person, access };
      onChange(current, result);
      if (origin === "search") setQuery(""); else retry();
      if (origin === "search" || !role) searchRef.current?.focus({ preventScroll: true });
      if (result) setChanged(result.id);
      if (origin === "undo") { toast.add({ title: t("Undone. Access is back as it was."), type: "success" }); return; }
      const notice = toast.add({
        type: "success", timeout: 6000,
        title: role ? t("{name} can {role}. Link access unchanged.", { name, role: t(roleVerb[role]) })
          : t("Removed access for {name}. {remaining}", { name, remaining: remainingAccess(access) }),
        actionProps: { children: t("Undo"), onClick: () => {
          if (running.current) return;
          toast.close(notice);
          void apply({ ...change, current: result, role: current?.roleId ?? null }, "undo");
        } },
      });
    } catch (error) {
      setFailure({ change, origin, conflict: refusedWith(error, 404, 409) });
    } finally {
      setRunning(false);
    }
  }
  const canGrant = ({ person, binding }: ShareMemberResult) => person.id !== owner?.id && binding?.roleId !== "site-admin";
  function grant(hit: ShareMemberResult, role: ShareRole) {
    const { person, access, binding } = hit;
    if (canGrant(hit)) void apply({ current: binding, subject: { type: "user", id: person.id }, role, name: nameOf(person), person, access }, "search");
  }
  function chooseWithKeys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !finding || !hits.length || busy) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step && event.key !== "Enter") return;
    event.preventDefault();
    if (!step) {
      const hit = hits[selected];
      if (event.metaKey || event.ctrlKey) grant(hit, "editor");
      else if (!hit.binding && !hit.access.inheritedRole && !hit.access.opensMainLink) grant(hit, "viewer");
      return;
    }
    const next = (selected + step + hits.length) % hits.length;
    setActive(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
  }

  function foundMember(hit: ShareMemberResult, index: number) {
    const { person, binding, access } = hit;
    const name = nameOf(person), role = binding?.roleId ?? null, isOwner = person.id === owner?.id;
    const stronger = strongerAccess(role, access);
    const otherAccess = stronger ? t(roleLabel[stronger]) : t(access.opensMainLink ? "views via link" : "No access yet");
    const detail = isOwner ? t("Owner")
      : role ? t("Has {role} access", { role: t(roleVerb[role]) }) + (stronger ? ` · ${otherAccess}` : "")
        : [person.email, otherAccess].filter(Boolean).join(" · ");
    return <li className={cn(member, "unified-result")} data-active={index === selected || undefined} id={`${listId}-${index}`} key={person.id}>
      <Identity person={person} name={name} detail={detail} isViewer={person.id === viewerId} />
      {canGrant(hit) ? <div className="flex flex-none items-center gap-2">
        <Button size="sm" className="min-w-12 aria-pressed:border-(--color-border-strong)" aria-pressed={role === "viewer"} disabled={blocked} aria-label={t("View access for {name}", { name })} onClick={() => grant(hit, "viewer")}>{t("View")}</Button>
        <Button size="sm" className="min-w-12 aria-pressed:border-(--color-border-strong)" aria-pressed={role === "editor"} disabled={blocked} aria-label={t("Edit access for {name}", { name })} onClick={() => grant(hit, "editor")}>{t("Edit")}</Button>
      </div> : <span className={roleText}>{t(isOwner ? "Owner" : "Can manage")}</span>}
    </li>;
  }
  function nothingFound() {
    if (failed) return <>{t("Could not search workspace members.")}<Button variant="ghost" size="sm" onClick={retry}>{t("Try again")}</Button></>;
    const email = isEmailLike(term);
    const outside = email && emailDomains.length > 0 && !emailDomains.includes(term.split("@")[1].toLowerCase());
    return <>
      {outside ? t("{email} is outside the workspace and can't be added here.", { email: term })
        : term.length < MIN_SEARCH_CHARS ? t("Type at least {n} characters.", { n: MIN_SEARCH_CHARS })
          : t("No matching members. Try a name or a full email.")}
      {email && onIndependentLink && <Button variant="ghost" size="sm" onClick={onIndependentLink}>{t("Create an independent link")}</Button>}
    </>;
  }
  function grantRow(binding: ShareBinding) {
    const { id, subject, person, access, roleId } = binding;
    const name = subjectName(binding), stronger = strongerAccess(roleId, access);
    const change = (role: ShareRole | null) => void apply({ current: binding, subject, role, name, person, access }, "roster");
    return <li className={member} key={id} data-flash={changed === id || undefined} onAnimationEnd={changed === id ? () => setChanged("") : undefined}>
      <Identity person={person} name={name} isViewer={person?.id === viewerId}
        detail={stronger ? t("{effective} · direct: {role}", { effective: t(roleLabel[stronger]), role: t(roleVerb[roleId]) }) : person?.email ?? null} />
      {!binding.canEdit ? <span className={roleText}>{t(roleLabel[roleId])}</span>
        : <Menu modal={false} align="end" trigger={<Button variant="ghost" size="sm" aria-label={t("Access for {name}", { name })} disabled={blocked}>
          {t(roleLabel[roleId])}<ChevronDown aria-hidden="true" />
        </Button>}>
          <MenuRadioGroup value={roleId} onValueChange={change}>
            {(["viewer", "commenter", "editor"] as const).map(role => <MenuRadioItem key={role} value={role} label={t(roleLabel[role])} closeOnClick />)}
            {subject.type !== "everyone" && <MenuGroup label={t(panel.canManageAdmins ? "Edit, plus sharing and versions" : "Owner only · edit, plus sharing")}>
              <MenuRadioItem value="site-admin" label={t("Can manage")} closeOnClick disabled={!panel.canManageAdmins} />
            </MenuGroup>}
          </MenuRadioGroup>
          <Separator />
          <MenuItem label={t("Remove access")} tone="danger" onClick={() => change(null)} />
        </Menu>}
    </li>;
  }

  const count = panel.bindingCount + (owner ? 1 : 0);
  return <>
    {!viewerId ? <Banner icon={<LogIn />} actions={<ButtonLink size="sm" target="_blank" rel="noopener noreferrer" href={loginHref()}>{t("Sign in")}</ButtonLink>}>
      {t("Sign in to add people or change link access.")}
    </Banner> : !panel.canManageMembers && !panel.canManageSharing && !panel.requiresManagementReason && <Banner icon={<ShieldCheck />}>
      {owner ? t("Only {owner} and people who can manage it can add people or change link access.", { owner: nameOf(owner) })
        : t("Only the owner and people who can manage it can add people or change link access.")}
    </Banner>}
    {panel.canManageMembers && <div className="grid min-w-0 gap-2">
      <div className="unified-search [&_svg]:start-3">
        <SearchField ref={searchRef} className="h-10 sm:h-10 dark:bg-input/32" value={query} readOnly={busy} disabled={!enabled} autoComplete="off" aria-controls={listId}
          aria-label={t("Add people by name or email")} placeholder={t("Add people by name or email")} onKeyDown={chooseWithKeys}
          onChange={event => { setQuery(event.target.value); setActive(0); setFailure(null); }} />
      </div>
      {finding && <div className={cn("flex items-center justify-end gap-2 max-sm:hidden", small)} aria-hidden="true"><Kbd>↵</Kbd>{t("view")} <Kbd>Ctrl/⌘↵</Kbd>{t("edit")}</div>}
    </div>}
    {failure && <Banner tone="danger" announce="assertive" actions={<Button size="sm" disabled={blocked} onClick={() => {
      if (!failure.conflict) { void apply(failure.change, failure.origin); return; }
      setFailure(null);
      retry();
      onReload();
    }}>{t("Try again")}</Button>}>
      {failure.conflict ? t("Access changed while you were editing. Refresh to see the current roles.")
        : t("Could not change access for {name}.", { name: failure.change.name })}
    </Banner>}
    {(finding || count > 0) && <section className="grid min-w-0 gap-2">
      <h3 className={sectionHeading}>{finding ? t("Workspace members") : <>{t("People with access")} <Count>{count}</Count></>}</h3>
      <ul id={listId} className="unified-members -mx-2 my-0 grid list-none p-0" aria-busy={busy || searching}>
        {finding ? <>
          {hits.map(foundMember)}
          {searching ? <li className={note} role="status"><Loader2 className="spin" aria-hidden="true" />{t("Searching workspace members…")}</li>
            : !hits.length && <li className={note}>{nothingFound()}</li>}
        </> : <>
          {owner && <li className={member}>
            <Identity person={owner} name={nameOf(owner)} detail={owner.email} isViewer={owner.id === viewerId} />
            <span className={roleText}>{t("Owner")}</span>
          </li>}
          {panel.bindings.map(grantRow)}
        </>}
      </ul>
      {!finding && panel.nextCursor && <div><Button size="sm" disabled={busy} onClick={onMore}>{t("Load more")}</Button></div>}
    </section>}
  </>;
}
