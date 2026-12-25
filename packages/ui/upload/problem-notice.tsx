import { AlertTriangle, X } from "lucide-react";
import { Banner, Button, ButtonLink } from "../design";
import { useUi } from "../runtime";
import { UploadProblem, type QuotaDetails } from "./core/problem";

export const problemFrom = (error: unknown, fallback: string) => error instanceof UploadProblem ? error : new UploadProblem("unknown", fallback);

export const quotaTitle = ({ kind }: QuotaDetails) => kind === "sites" ? "You have reached your artifact limit" : "Not enough space for this upload";

function size(bytes: number) {
  const [unit, name] = bytes < 2 ** 20 ? [2 ** 10, "KB"] : bytes < 2 ** 30 ? [2 ** 20, "MB"] : [2 ** 30, "GB"];
  const amount = bytes / unit;
  return `${name === "KB" ? Math.max(1, Math.round(amount)) : Math.round(amount * 10) / 10} ${name}`;
}

/** `again` repeats the upload with the same file. */
export function ProblemNotice({ problem: { message, quota }, titled = true, again, close }: { problem: UploadProblem; titled?: boolean; again?: () => void; close?: () => void }) {
  const { t, Link } = useUi();
  if (!quota) return <Banner tone="danger" announce="assertive" actions={<>
    {again && <Button size="sm" onClick={again}>{t("Try again")}</Button>}
    {close && <Button size="sm" variant="ghost" iconOnly aria-label={t("Close")} onClick={close}><X aria-hidden="true" /></Button>}
  </>}>{message}</Banner>;
  const { kind, used, limit, requested } = quota;
  return <Banner tone="danger" announce="assertive" icon={<AlertTriangle size={16} />} title={titled ? t(quotaTitle(quota)) : undefined}
    actions={<ButtonLink size="sm" component={Link} href="/?scope=owned">{t("View your artifacts")}</ButtonLink>}>
    <p className="m-0">{kind === "sites"
      ? t("You have {used} of {limit} artifacts. Delete one, or upload this as a new version of another.", { used, limit })
      : t("You use {used} of {limit}, and this upload needs {requested} more. Delete an artifact or upload smaller files.", { used: size(used), limit: size(limit), requested: size(requested) })}</p>
  </Banner>;
}
