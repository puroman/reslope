import { useState } from "react";
import { countText, formatDate } from "@reslope/contracts/i18n";
import { Banner, Button } from "../design";
import CommandBlock from "../guide/command-block";
import TokenCreate from "../guide/token-create";
import { useUi } from "../runtime";
import AccessList from "./access-list";

type Token = { id: string; name: string; createdAt: number; lastUsedAt: number | null };

function NewToken({ refresh }: { refresh: () => void }) {
  const { t } = useUi();
  const [secret, reveal] = useState<string>();
  const dismiss = <Button size="sm" onClick={() => reveal(undefined)}>{t("Dismiss token")}</Button>;
  return <>
    <TokenCreate framed onCreated={value => { reveal(value); refresh(); }} />
    {/* On a phone the token takes the full width, with the button under it. */}
    {secret && <div className="max-sm:[&>.ds-banner>:first-child]:basis-full"><Banner actions={dismiss} announce="polite" tone="success"
      title={t("Copy this token now. It is shown only once; revoke it here when no longer needed.")}>
      <div className="mt-2"><CommandBlock command={secret} /></div>
    </Banner></div>}
  </>;
}

export default function PublishTokensCard() {
  const { locale, t } = useUi();
  return <AccessList<Token> resource="tokens" label={t("Publish tokens")}
    count={n => countText(t, n, "{n} token", "{n} tokens")}
    action={t("Revoke token")} failure={t("Failed to revoke the token")}
    empty={t("No tokens yet. When you have an agent publish, it will walk you through authorization.")}
    describe={({ name, createdAt }) => ({ title: name, detail: t("Created {date}", { date: formatDate(createdAt, locale) }) })}>
    {refresh => <NewToken refresh={refresh} />}
  </AccessList>;
}
