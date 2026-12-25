import type { PublicInstance } from "@reslope/contracts/instance";
import { ButtonLink, FocusCard } from "../design";
import { ConnectAgent } from "../guide/connect-agent";
import { useUi } from "../runtime";
import googleMark from "./google-mark.svg?url";

export default function SignInLanding({ instance, loginUrl, guestUrl }: { instance?: PublicInstance; loginUrl: string; guestUrl?: string }) {
  const { siteName, t } = useUi();
  const google = instance?.signInProvider === "google";
  const domains = instance?.signInDomains;
  const introduction = domains?.length
    ? t("Sign in with your {domain} account to see the artifacts your team shares.", { domain: domains.join(", ") })
    : t("Sign in to see the artifacts shared with you.");

  return <FocusCard title={siteName} titleId="signin-landing-title" description={introduction}>
    <div className="grid w-full gap-2">
      <ButtonLink data-sign-in="team" href={loginUrl} size="lg" variant="primary">
        {google && <img alt="" width={16} height={16} src={googleMark} />}
        {google ? t("Continue with Google") : t("Sign in")}
      </ButtonLink>
      {guestUrl && <ButtonLink data-sign-in="guest" href={guestUrl} size="lg" variant="ghost">{t("Sign in as a guest")}</ButtonLink>}
      <ConnectAgent place="sign-in" />
    </div>
  </FocusCard>;
}
