import { useState } from "react";
import type { SharePanelData } from "@reslope/contracts/share-panel";
import { Button, Input, useConfirm, useToast } from "../design";
import { useUi } from "../runtime";
import { hint, small } from "./classes";
import { copyText } from "./copy-text";
import { refusedWith, sharingRequest } from "./sharing-request";
import type { SharingController } from "./use-sharing";

export function AppAccess({ panel, controller }: { panel: SharePanelData; controller: SharingController }) {
  const { t, path } = useUi(), { confirm } = useConfirm(), toast = useToast();
  const [email, setEmail] = useState(""), [manual, setManual] = useState("");
  const disabled = controller.status !== "ready";
  const invitations = panel.appInvitations ?? [];
  if (!panel.canInviteToApp && !panel.appMember && !invitations.length) return null;

  async function copy(token: string) {
    const url = new URL(path("/v/" + token), window.location.origin).href;
    if (await copyText(url)) {
      setManual("");
      toast.add({ type: "success", title: t("Invitation copied. Send it to the invited person.") });
    } else setManual(url);
  }
  async function invite() {
    if (controller.isWriting()) return;
    try {
      const { token } = await controller.write((request, site) => sharingRequest<{ token: string }>(request, site + "/app-access",
        { method: "POST", body: { email: email.trim() } }), [401, 404]);
      setEmail("");
      await copy(token);
    } catch (error) {
      toast.add({ title: refusedWith(error, 403) ? t("This server does not allow that address to sign in.")
        : refusedWith(error, 409) ? t("Check whether they already joined and the main link is still private.")
        : t("Could not create the invitation. Check the address and try again.") });
    }
  }
  async function remove(invite?: { id: string; email: string }) {
    if (!await confirm({
      title: invite ? t("Revoke app access for {email}?", { email: invite.email }) : t("Leave this app?"),
      description: invite ? t("The invitation stops working. Existing records and any separate permissions stay in place.")
        : t("Your invitation will stop working. Your records will remain. Previously shared summaries may remain visible. Export, unshare or delete them before leaving. Any separate permissions stay in place."),
      confirmLabel: invite ? t("Revoke access") : t("Leave app"), danger: true,
    }) || controller.isWriting()) return;
    try {
      await controller.write((request, site) => sharingRequest(request, site + "/app-access", {
        method: "DELETE", body: invite ? { inviteId: invite.id } : { accountId: panel.viewerId },
      }));
      setManual("");
      if (!invite) window.location.assign(path("/"));
      else toast.add({ title: t("App access revoked"), type: "success" });
    } catch { toast.add({ title: t("Could not confirm the change. Check access and try again.") }); }
  }
  return <section className="grid min-w-0 gap-2 border-t border-border pt-4">
    <b className="font-medium">{t("Can use app")}</b>
    {panel.canInviteToApp && <>
      <p className={hint}>{t("Invite one person to use and save data in this app. This gives no editing or management rights. Send them the link within seven days.")}</p>
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void invite(); }}>
        <Input type="email" aria-label={t("Invite by email")} placeholder={t("Email address")} className="min-w-0 flex-1 basis-40"
          required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />
        <Button type="submit" disabled={disabled || !email.trim()}>{t("Create invite link")}</Button>
      </form>
    </>}
    {manual && <Input value={manual} aria-label={t("Copy this invitation")} readOnly onFocus={event => event.currentTarget.select()} />}
    {invitations.map(invite => <div key={invite.id} className="flex flex-wrap items-center gap-2">
      <span className="grid min-w-0 flex-1 basis-24 wrap-anywhere">{invite.email}
        <small className={small}>{t(invite.joined ? "Joined" : "Invited")}</small></span>
      {invite.token && <Button size="sm" variant="ghost" onClick={() => void copy(invite.token!)}>{t("Copy invite")}</Button>}
      <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void remove(invite)}>{t("Revoke access")}</Button>
    </div>)}
    {panel.appMember && <Button disabled={disabled} onClick={() => void remove()}>{t("Leave app")}</Button>}
  </section>;
}
