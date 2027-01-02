import type { ViewerAccess } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import type { useUi } from "../runtime";
import type { useAudienceText } from "./audience-text";
import { accessAudience, followsScope, listsEveryone, type AccessAudience, type LinkState, type Sharing } from "./share-model";

/** A change of the link that waits for a yes. */
export type Ask = { kind: "audience"; to: AccessAudience } | { kind: "viewers"; to: ViewerAccess } | { kind: "stop" | "reset-passcode" | "follow" };
type Words = Pick<ReturnType<typeof useUi>, "t" | "locale"> & { audience: ReturnType<typeof useAudienceText> };

/** Who may change the content through the link. A passcode never lets anyone edit. */
export function editsByLink(audience: AccessAudience, { viewerAccess }: Pick<LinkState, "viewerAccess">) {
  return viewerAccess?.effective === "edit" && audience !== "private" && audience !== "passcode";
}
/**
 * People on the list who may edit only because the link lets them. The server says for each of them whether it admits them.
 * Not for an open link: it admits everybody, also accounts that may not edit, and Share says there who can edit.
 */
export function liftedByLink({ bindings }: Pick<Sharing["panel"], "bindings">, link: LinkState | null) {
  const audience = link && accessAudience(link.policy);
  if (!link || !audience || audience === "anyone" || !editsByLink(audience, link)) return [];
  const below = (role?: string | null) => !role || role === "viewer" || role === "commenter";
  return bindings.filter(({ person, roleId, access }) => person && access?.opensMainLink && below(roleId) && below(access.inheritedRole));
}
/** True when some of those who can open the link now can't afterwards. */
export function losesAccess(from: AccessAudience, to: AccessAudience) {
  return from !== to && from !== "private" && to !== "anyone" && !(from === "tenant" && to === "login");
}

/** Says who gains and who loses what, before anything changes. */
export function question(ask: Ask, { panel, link }: { panel: Sharing["panel"]; link: LinkState }, title: string, { t, locale, audience }: Words) {
  const from = accessAudience(link.policy);
  const open = listsEveryone(panel);
  const shut = t("The link then lets nobody edit “{title}”.", { title });
  const gone = from === "tenant" && link.organization?.canSelect === false && t("You can't choose “{level}” here again.", { level: audience.label(from) });
  const newAccess = (policy: LinkState["policy"]) => {
    const to = accessAudience(policy);
    return [
      t("Now: {before}. After: {after}.", { before: audience.label(from), after: audience.label(to) }),
      !(open && to !== "anyone") && !(to === "private" && losesAccess(from, to)) && audience.hint(to),
      open && to !== "anyone" ? t("Anyone can still open it, because the list of people includes everyone.")
        : losesAccess(from, to) && t(to === "private" ? "Everyone who uses the link loses access, except people and groups on the list."
          : "Everyone else who uses the link loses access, except people and groups on the list."),
      open === undefined && to !== "anyone" && t("If the list of people includes everyone, anyone can still open it."),
      link.policy.audience === "public" && policy.audience !== "public" && t("It leaves the public list."),
      link.policy.audience !== "public" && policy.audience === "public" && t("It also appears in the public list."),
      editsByLink(from, link) && !editsByLink(to, link) && shut,
      losesAccess(from, to) && link.links > 0 && countText(t, link.links, "{n} separate link keeps working.", "{n} separate links keep working."),
      to !== from && gone,
    ];
  };
  const asked = (heading: string, confirm: string, text: (string | false)[], danger = false) => ({ heading, confirm, danger, text: text.filter(Boolean).join(" ") });

  if (ask.kind === "audience") {
    const heading = ask.to === "private" ? t("Make “{title}” private?", { title })
      : t(!editsByLink(ask.to, link) ? "Let {people} view “{title}”?" : ask.to === "anyone" ? "Let {people} view “{title}”, and {editors} edit it?" : "Let {people} edit “{title}”?",
        { people: audience.people(ask.to), editors: audience.editors(ask.to), title });
    return asked(heading, t("Change access"), newAccess({ ...link.policy, audience: ask.to }));
  }
  if (ask.kind === "viewers") return ask.to === "edit"
    ? asked(t("Let {people} edit “{title}”?", { people: audience.editors(from), title }), t("Allow editing"),
      [t("They can read its source, change its content and publish new versions, but not rename, share or delete it.")])
    : asked(t("Stop editing by link?"), t("Stop editing by link"),
      [shut, t("People and groups on the list keep their roles.")]);
  if (ask.kind === "reset-passcode") return asked(t("Make a new passcode for “{title}”?", { title }), t("Make new passcode"),
    [t("The old passcode stops working. Everyone who uses it needs the new one.")]);
  if (ask.kind === "follow") {
    const next = link.follow ?? link, to = accessAudience(next.policy);
    return asked(t("Restore default sharing?"), t("Restore default sharing"), [
      t(next.source === "folder" ? "“{title}” is then shared like its collection “{folder}”, also when that changes."
        : next.source === "all" ? "“{title}” is then shared like the whole library, also when that changes."
          : "“{title}” gets the access that new artifacts get.", { title, folder: next.sourceName ?? "" }),
      ...newAccess(next.policy),
      editsByLink(to, link) && t("It can be edited by {people}.", { people: audience.editors(to) }),
      !losesAccess(from, to) && t("People and groups on the list keep their access."),
      t(next.policy.comments ? "Comments are on." : "Comments are off."),
    ]);
  }
  const keeps = new Set(["owner", "tenant-admin"]), named = panel.bindings.filter(({ access }) => !keeps.has(access?.inheritedRole ?? ""));
  const more = panel.bindingCount - panel.bindings.length;
  const losing = [
    ...from === "private" ? [] : [audience.label(from)],
    ...named.map(binding => audience.subject(binding)),
    ...(panel.appInvitations ?? []).map(invite => invite.email),
    ...more > 0 ? [countText(t, more, "{n} more person or group", "{n} more people or groups")] : [],
  ];
  return asked(t("Stop all sharing?"), t("Stop all sharing"), [
    t(panel.owner && panel.owner.id === panel.viewerId ? "Only you and administrators will be able to open “{title}”."
      : "Only the owner and administrators will be able to open “{title}”.", { title }),
    losing.length > 0 && t("They lose access: {names}.", { names: new Intl.ListFormat(locale).format(losing) }),
    link.links > 0 && countText(t, link.links, "{n} separate link stops working for good.", "{n} separate links stop working for good."),
    link.policy.audience === "public" && t("It leaves the public list."),
    followsScope(link) && t(link.source === "folder" ? "It stops following the collection “{folder}”." : "It stops following the shared library.", { folder: link.sourceName ?? "" }),
    link.policy.comments && t("Comments are turned off, but none are deleted."),
    gone,
  ], true);
}
