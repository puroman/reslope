import { createContext, useContext, useState, type ReactNode, type RefObject } from "react";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { launchUrl, ticketPath, readLaunchLookup } from "@reslope/contracts/launch";
import { Banner, Button, Checkbox, Dialog, Field, Input, useToast } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { onlyHere } from "@reslope/ui/sharing/only-here";
import { DocumentContext } from "./document";
import { iconQuery, shortcutArtwork, shortcutIcons, type ShortcutIcon } from "./shortcut-icons";

export type CreateShortcut = (input: { slug: string; siteId?: string; title: string; icon: ShortcutIcon; personalized: boolean }) =>
  Promise<"created" | "cancelled" | "unsupported">;

type DesktopOptions = { create: CreateShortcut; platform?: "darwin" | "linux" | "win32" };
const DesktopShortcut = createContext<DesktopOptions | undefined>(undefined);

export function ShortcutProvider({ children, create, platform }: DesktopOptions & { children: ReactNode }) {
  return <DesktopShortcut.Provider value={{ create, platform }}>{children}</DesktopShortcut.Provider>;
}

export function useShortcutLabel() {
  const { t } = useUi();
  const desktop = useContext(DesktopShortcut);
  if (import.meta.env.VITE_DESKTOP && !desktop) return;
  switch (desktop?.platform) {
    case "darwin": return t("Create Finder shortcut");
    case "linux": return t("Create app shortcut");
    case "win32": return t("Create desktop shortcut");
    default: return t("Create shortcut");
  }
}

export function ShortcutPreview({ icon, title }: { icon: ShortcutIcon; title: string }) {
  return <div className="grid justify-items-center gap-2 rounded-xl bg-muted px-3 py-4 text-center">
    <Artwork icon={icon} />
    <bdi className="max-w-full truncate text-sm font-medium">{title}</bdi>
  </div>;
}

function Artwork({ icon, small }: { icon: ShortcutIcon; small?: boolean }) {
  const { mark, path } = useUi();
  if (!import.meta.env.VITE_DESKTOP && icon === "reslope" && typeof mark === "string") return <img width={small ? 32 : 64} height={small ? 32 : 64} alt="" src={path("/icon.png")} />;
  return <img width={small ? 32 : 64} height={small ? 32 : 64} alt=""
    src={"data:image/svg+xml," + encodeURIComponent(shortcutArtwork(icon, 192))} />;
}

export function ShortcutEditor({ slug, viewer, close, finalFocus }: {
  slug: string; viewer: { identityDigest: string } | { userId: string; siteId: string }; close: () => void; finalFocus?: RefObject<HTMLElement | null>;
}) {
  const { t, request, siteName, mark } = useUi(), { add } = useToast();
  const { create, platform } = useContext(DesktopShortcut) ?? {};
  const label = useShortcutLabel();
  const state = useContext(DocumentContext);
  const [personalized, personalize] = useState(false);
  const defaultName = create ? "Reslope" : siteName;
  const [name, rename] = useState(defaultName);
  const [choice, choose] = useState<ShortcutIcon>("reslope");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const icon = personalized ? choice : "reslope", title = personalized ? name.trim() : defaultName;
  const labels = { reslope: typeof mark === "string" ? siteName : t("Reslope ring"), blue: t("Blue graph"), green: t("Green check") };
  async function submit() {
    if (!title || busy) return;
    setBusy(true);
    setProblem("");
    try {
      if (create) {
        const result = await create({ slug, siteId: "siteId" in viewer ? viewer.siteId : undefined, title, icon, personalized });
        if (result === "unsupported") {
          setProblem(onlyHere()
            ? t("This installation cannot create shortcuts. You can still pin the artifact in your local library.")
            : t("This installation cannot create shortcuts. Open the artifact in your browser, choose More → Create shortcut, then install or bookmark the page that opens."));
          return;
        }
        if (result === "created") add({ title: platform === "darwin" ? t("Shortcut saved. Drag it from Finder to the Dock to keep it there.")
          : platform === "win32" ? t("Desktop shortcut created. Right-click it to pin it if Windows offers that option.")
          : platform === "linux" ? t("Shortcut saved. Look for it in your applications menu.") : t("Shortcut created") });
        close();
        return;
      }
      const server = state?.publicBase;
      if (import.meta.env.VITE_DESKTOP || !state || server !== location.origin + (state.basename === "/" ? "" : state.basename)) throw new Error();
      const options = { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) } as const;
      // Bind even this GET to the person who opened the editor. Another tab may have switched accounts.
      let account: string;
      if ("userId" in viewer) account = viewer.userId;
      else {
        const current = await request("/api/v1/auth/me?controls=feed", options);
        const identity = current.ok && await current.json();
        if (identity.identityDigest !== viewer.identityDigest || !identity.user?.id) throw new Error();
        account = identity.user.id;
      }
      const response = await request(ticketPath(slug), { ...options, headers: { [ACCOUNT_HEADER]: account } });
      if (!response.ok) throw new Error();
      const ticket = readLaunchLookup(await response.json());
      if (!ticket || ticket.slug !== slug || "siteId" in viewer && ticket.id !== viewer.siteId) throw new Error();
      const address = launchUrl({ server, id: ticket.id, account: ticket.account }) + iconQuery(icon);
      // The browser's rename field is local. Never send the suggested name in a link, manifest or request.
      if (personalized && title !== defaultName) sessionStorage.setItem("reslope:install:" + address, title);
      if (location.origin + location.pathname + location.search === address) {
        // Setting just the fragment would leave the editor open and forward the hint to the preview.
        history.replaceState(history.state, "", address + "#install");
        location.reload();
      } else location.assign(address + "#install");
    } catch {
      setProblem(navigator.onLine ? t("Could not prepare this shortcut. Check your access and server support, then try again.")
        : t("You’re offline. Reconnect and try again."));
    } finally { setBusy(false); }
  }
  return <Dialog open title={label} finalFocus={finalFocus} closeDisabled={busy} onOpenChange={open => { if (!open && !busy) close(); }}
    footer={<>
      <Button disabled={busy} onClick={close}>{t("Cancel")}</Button>
      <Button variant="primary" busy={busy} disabled={busy || !title} onClick={() => void submit()}>{create ? label : t("Continue")}</Button>
    </>}>
    <ShortcutPreview icon={icon} title={title || t("Shortcut name")} />
    <div className="grid gap-2">
      <label className="flex cursor-pointer items-center gap-2 font-medium">
        <Checkbox checked={personalized} disabled={busy} onChange={event => personalize(event.target.checked)} />
        {t("Customize name and icon")}
      </label>
      <span className="text-sm text-muted-foreground">{t("Anyone using this device can see the shortcut. Opening the current version requires your account.")}</span>
    </div>
    {personalized && <>
      <Field label={t("Shortcut name")} hint={!create && t("Enter this name when your browser asks. Some browsers keep the default name or icon.")}>
        <Input value={name} disabled={busy} autoComplete="off" spellCheck={false} maxLength={64} onChange={event => rename(event.target.value)} />
      </Field>
      <div role="group" aria-label={t("Shortcut icon")} className="flex gap-3">
        {shortcutIcons.map(option => <Button key={option} pressed={option === icon} disabled={busy} className="p-1.5"
          onClick={() => choose(option)} aria-label={labels[option]}><Artwork small icon={option} /></Button>)}
      </div>
    </>}
    <span className="text-sm text-muted-foreground">{t("Removing the shortcut from your device keeps the artifact, pins and sharing unchanged.")}</span>
    {problem && <Banner tone="warning" announce="assertive">{problem}</Banner>}
  </Dialog>;
}
