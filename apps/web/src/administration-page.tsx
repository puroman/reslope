import { Terminal } from "lucide-react";
import { useLocation } from "react-router";
import { ButtonLink, FocusCard } from "@reslope/ui/design";
import CommandBlock from "@reslope/ui/guide/command-block";
import { useUi } from "@reslope/ui/runtime";
import { focusStack } from "./focus-classes";
import { RouterLink } from "./router-link";

const GUIDE = "https://github.com/puroman/reslope/blob/main/docs/CLI-ADMIN.md";

/** The two pages that the administrator of one workspace used, and the powers that do the same. */
const WORKSPACE_POWERS: Record<string, string> = { "/tenants": "workspaces", "/authorization": "workspaces,artifacts" };

/** What the addresses of the former administration pages open. SECURITY: the same for everybody, so it does not tell who is an administrator. */
export function AdministrationPage() {
  const { t } = useUi();
  const powers = WORKSPACE_POWERS[useLocation().pathname.replace(/\/$/, "")];
  return <FocusCard title={t("Administration is in the command line")} glyph={<Terminal size={20} />}
    description={powers ? t("The administrator of a workspace signs in with this command.") : t("An administrator signs in with this command.")}>
    <div className={focusStack}>
      <CommandBlock command={"reslope login --allow " + (powers ?? "admin")} copyLabel={t("Copy the command")} />
      <ButtonLink className="w-full" variant="primary" size="lg" component={RouterLink} href="/">{t("Back to the library")}</ButtonLink>
      <ButtonLink className="w-full" variant="ghost" size="lg" href={GUIDE} target="_blank" rel="noopener">{t("Read the guide")}</ButtonLink>
    </div>
  </FocusCard>;
}
