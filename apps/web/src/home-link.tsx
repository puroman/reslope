import type { Translator } from "@reslope/contracts/i18n";
import { ButtonLink } from "@reslope/ui/design";
import { RouterLink } from "./router-link";

/** The way out of a page with a single card. It steps back where another button is the main one. */
export function HomeLink({ t, quiet }: { t: Translator; quiet?: boolean }) {
  return <ButtonLink className="w-full" component={RouterLink} href="/" size="lg" variant={quiet ? "ghost" : "primary"}>{t("Back to home")}</ButtonLink>;
}
