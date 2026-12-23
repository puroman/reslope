import type { ReactNode } from "react";
import { UiProvider } from "@reslope/ui/runtime";
import { translator, type Locale } from "../../apps/web/src/i18n";

export function FixtureLocale({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <UiProvider t={translator(locale)} path={path => path} locale={locale}>{children}</UiProvider>;
}
