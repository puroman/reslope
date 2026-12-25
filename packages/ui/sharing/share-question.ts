import type { ViewerAccess } from "@reslope/contracts/sharing-policy";
import { countText } from "@reslope/contracts/i18n";
import type { useUi } from "../runtime";
import type { useAudienceText } from "./audience-text";
import { accessAudience, type AccessAudience, type LinkState, type Sharing } from "./share-model";

/** A change of the link that waits for a yes. */
export type Ask = { kind: "audience"; to: AccessAudience } | { kind: "viewers"; to: ViewerAccess } | { kind: "stop" | "reset-passcode" | "follow" };
type Words = Pick<ReturnType<typeof useUi>, "t" | "locale"> & { audience: ReturnType<typeof useAudienceText> };

/** Who may change the content through the link. A passcode never lets anyone edit. */
export function editsByLink(audience: AccessAudience, { viewerAccess }: Pick<LinkState, "viewerAccess">) {
  return viewerAccess?.effective === "edit" && audience !== "private" && audience !== "passcode";
}
/** True when some of those who can open the link now can't afterwards. */
export function losesAccess(from: AccessAudience, to: AccessAudience) {
  return from !== to && from !== "private" && to !== "anyone" && !(from === "tenant" && to === "login");
}

/** Says who gains and who loses what, before anything changes. */
export function question(ask: Ask, { panel, link }: { panel: Sharing["panel"]; link: LinkState }, title: string, { t, locale, audience }: Words) {
  const from = accessAudience(link.policy);
  const editors = (to: AccessAudience) => to === "anyone" ? t("everyone with an account on this server") : audience.people(to);
  const newAccess = (policy: LinkState["policy"]) => {
    const to = accessAudience(policy);
    return [
      t("Now: {before}. After: {after}.", { before: audience.label(from), after: audience.label(to) }),
      audience.hint(to),
      to === "anyone" && editsByLink(to, link) && t("Everyone with an account on this server can also edit it."),
      losesAccess(from, to) && t(to === "private" ? "Everyone who uses the link loses access. People added by name keep theirs."
        : "Everyone else who uses the link loses access. People added by name keep theirs."),
      link.policy.audience === "public" && policy.audience !== "public" && t("It leaves the public list."),
      link.policy.audience !== "public" && policy.audience === "public" && t("It also appears in the public list."),
      to === "private" && link.links > 0 && countText(t, link.links, "{n} separate link keeps working.", "{n} separate links keep working."),
    ];
  };
  const asked = (heading: string, confirm: string, text: (string | false)[], danger = false) => ({ heading, confirm, danger, text: text.filter(Boolean).join(" ") });

  if (ask.kind === "audience") {
    const heading = ask.to === "private" ? t("Make “{title}” private?", { title })
      : t(ask.to !== "anyone" && editsByLink(ask.to, link) ? "Let {people} edit “{title}”?" : "Let {people} view “{title}”?", { people: audience.people(ask.to), title });
    return asked(heading, t("Change access"), newAccess({ ...link.policy, audience: ask.to }));
  }
  if (ask.kind === "viewers") return ask.to === "edit"
    ? asked(t("Let {people} edit “{title}”?", { people: editors(from), title }), t("Allow editing"),
      [t("They will be able to change this artifact and publish new versions.")])
    : asked(t("Stop editing by link?"), t("Stop editing by link"),
      [t("People who open the link can then only view “{title}”. People added as editors can still edit it.", { title })]);
  if (ask.kind === "reset-passcode") return asked(t("Make a new passcode?"), t("Make new passcode"),
    [t("The old passcode stops working. Everyone who uses it needs the new one.")]);
  if (ask.kind === "follow") {
    const next = link.follow ?? link;
    return asked(t("Restore default sharing?"), t("Restore default sharing"), [
      t(next.source === "folder" ? "“{title}” is then shared like its folder “{folder}”, also when that changes."
        : next.source === "all" ? "“{title}” is then shared like the whole library, also when that changes."
          : "“{title}” gets the access that new artifacts get.", { title, folder: next.sourceName ?? "" }),
      ...newAccess(next.policy),
      accessAudience(next.policy) !== "anyone" && editsByLink(accessAudience(next.policy), link) && t("They can edit it."),
      t(next.policy.comments ? "Comments are on." : "Comments are off."),
    ]);
  }
  const keeps = new Set(["owner", "tenant-admin"]), named = panel.bindings.filter(({ access }) => !keeps.has(access?.inheritedRole ?? ""));
  const more = panel.bindingCount - panel.bindings.length;
  const losing = [
    ...from === "private" ? [] : [audience.label(from)],
    ...named.map(binding => audience.subject(binding)),
    ...more > 0 ? [countText(t, more, "{n} more person or group", "{n} more people or groups")] : [],
  ];
  return asked(t("Stop all sharing?"), t("Stop all sharing"), [
    t(panel.owner && panel.owner.id === panel.viewerId ? "Only you and workspace administrators will be able to open “{title}”."
      : "Only the owner and workspace administrators will be able to open “{title}”.", { title }),
    losing.length > 0 && t("They lose access: {names}.", { names: new Intl.ListFormat(locale).format(losing) }),
    link.links > 0 && countText(t, link.links, "{n} separate link stops working for good.", "{n} separate links stop working for good."),
    link.policy.audience === "public" && t("It leaves the public list."),
    link.policy.comments && t("Comments are turned off."),
  ], true);
}
