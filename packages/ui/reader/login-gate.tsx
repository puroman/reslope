import { useRef, useState, type ReactNode } from "react";
import { Lock, LogIn } from "lucide-react";
import { Banner, Button, ButtonLink, Dialog } from "../design";
import { useUi } from "../runtime";

const REASONS = {
  edit: ["Sign in to edit", "Sign in with an account that has edit access, or use an editable share link."],
  fork: ["Sign in to save a copy", "Sign in to create your own copy of this artifact."],
} as const;
export type GateAction = keyof typeof REASONS;

/** A menu entry for something that needs an account. */
export function LockedAction({ label, icon, onOpen }: { label: string; icon: ReactNode; onOpen: () => void }) {
  const { t } = useUi();
  const hint = t("Sign in required");
  return <Button role="menuitem" variant="menu" className="reader-menu-action" onClick={onOpen} aria-label={`${label} (${hint})`}>
    <span className="flex-none text-(--color-text-secondary)" aria-hidden="true">{icon}</span>
    {label}
    <span className="ms-auto inline-flex flex-none items-center gap-1 text-[13px]/[18px] text-(--color-text-secondary) sm:text-xs/4"><Lock size={14} aria-hidden="true" /> {hint}</span>
  </Button>;
}

/** Explains why an account is needed and signs in from a new tab, so that the reader stays where it is. */
export default function LoginGate({ action, returnTo, onClose }: { action: GateAction; returnTo: string; onClose: () => void }) {
  const { t, path } = useUi();
  const [open, setOpen] = useState(true);
  const signIn = useRef<HTMLAnchorElement>(null);
  const [title, body] = REASONS[action];
  return <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={next => { if (!next) onClose(); }}
    title={t(title)} description={t(body)} initialFocus={signIn}
    footer={<>
      <Button variant="ghost" onClick={() => setOpen(false)}>{t("Keep browsing")}</Button>
      <ButtonLink ref={signIn} variant="primary" href={path(`/api/auth/login?return_to=${encodeURIComponent(path(returnTo))}`)} target="_blank" rel="noopener noreferrer">
        <LogIn size={14} aria-hidden="true" /> {t("Sign in with your company account")}
      </ButtonLink>
    </>}>
    <Banner icon={<Lock size={16} />}>
      {t("Signing in does not claim anonymous sites. Open your Account page in the browser that created them to add them to your account.")}
    </Banner>
  </Dialog>;
}
