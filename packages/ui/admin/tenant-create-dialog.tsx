import { useEffect, useState } from "react";
import { Field, Input } from "../design";
import { useUi } from "../runtime";
import TenantFormDialog from "../tenants/tenant-form-dialog";

const IDENTIFIER = "[a-z][a-z0-9-]{1,62}";
const valid = (slug: string) => new RegExp(`^${IDENTIFIER}$`).test(slug);

function useAvailability(slug: string) {
  const { t, json } = useUi();
  const [check, setCheck] = useState<{ slug: string; available?: boolean; error?: string }>();
  if (check && check.slug !== slug) setCheck(undefined);

  useEffect(() => {
    if (!valid(slug)) return;
    let current = true;
    const timer = setTimeout(() => {
      json<{ available: boolean }>(`/api/admin/tenants/availability?slug=${encodeURIComponent(slug)}`)
        .catch((cause: Error) => ({ error: cause.message }))
        .then(answer => { if (current) setCheck({ ...answer, slug }); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [slug, json]);

  function verdict() {
    if (!slug) return "";
    if (!valid(slug)) return t("Enter a valid identifier to check availability.");
    if (check?.slug !== slug) return t("Checking availability…");
    return t(check.error ?? (check.available ? "Identifier available" : "This workspace identifier is already in use"));
  }
  return { message: verdict(), available: check?.slug === slug && check.available };
}

export default function TenantCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => Promise<void> }) {
  const { t, json } = useUi();
  const [name, setName] = useState(""), [slug, setSlug] = useState(""), [email, setEmail] = useState("");
  const { available, message } = useAvailability(slug);
  async function create() {
    await json("/api/tenants", { method: "POST", body: { name: name.trim(), slug, adminEmail: email.trim() } });
    await onCreated();
  }
  const title = t("Create tenant");
  return <TenantFormDialog title={title} confirmLabel={title} disabled={!name.trim() || !email || !available} onSubmit={create} onClose={onClose}>
    <Field label={t("Tenant name")}><Input autoFocus required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></Field>
    <Identifier value={slug} message={message} change={setSlug} />
    <Field label={t("First administrator email")} hint={t("Use an active account that has already signed in with a verified email.")}>
      <Input required type="email" value={email} onChange={event => setEmail(event.target.value)} />
    </Field>
    <p>{t("Creating a tenant does not change the administrator's default publishing tenant.")}</p>
  </TenantFormDialog>;
}

function Identifier({ value, message, change }: { value: string; message: string; change: (value: string) => void }) {
  const { t } = useUi();
  const hint = <>
    {t("2–63 lowercase letters, digits or hyphens. Start with a letter. Cannot be changed later.")}
    <span role="status" className="admin-hint-line admin-reserve-line">{message}</span>
  </>;
  return <Field label={t("English identifier")} hint={hint}>
    <Input required minLength={2} maxLength={63} pattern={IDENTIFIER} autoCapitalize="none" spellCheck={false}
      value={value} onChange={event => change(event.target.value.toLowerCase().trim())} />
  </Field>;
}
