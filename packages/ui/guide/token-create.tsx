import { useState, type FormEvent } from "react";
import { cn } from "../cn";
import { Banner, Button, Field, Input, SettingsRows } from "../design";
import { useUi } from "../runtime";

type Props = { onCreated: (token: string) => void; framed?: boolean };
export default function TokenCreate({ framed, onCreated }: Props) {
  const { t, request } = useUi();
  const [name, setName] = useState("");
  const [status, setStatus] = useState<{ busy?: boolean; error?: string }>({});
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || status.busy) return;
    setStatus({ busy: true });
    try {
      const response = await request("/api/v1/me/tokens", { method: "POST", body: JSON.stringify({ name }), headers: { "content-type": "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      onCreated(data.token);
      setName("");
      setStatus({});
    } catch (cause) { setStatus({ error: cause instanceof Error ? cause.message : t("Network error. Try again later.") }); }
  }
  const form = <form onSubmit={submit} className={cn("token-create flex flex-wrap items-end gap-3", framed && "px-4 py-3")}>
    <Field className="flex-[1_1_192px]" label={t("Token name")}>
      <Input autoComplete="off" placeholder={t("For example: My agent")} value={name} onChange={event => setName(event.target.value)} required maxLength={80} />
    </Field>
    <Button variant="primary" disabled={status.busy || !name.trim()} type="submit">{status.busy ? t("Creating…") : t("Create personal token")}</Button>
    {status.error && <div className="basis-full"><Banner tone="danger" announce="assertive">{status.error}</Banner></div>}
  </form>;
  return framed ? <SettingsRows>{form}</SettingsRows> : form;
}
