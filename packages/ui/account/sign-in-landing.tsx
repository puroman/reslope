import type { PublicInstance } from "@reslope/contracts/instance";
import { ButtonLink, FocusCard } from "../design";
import { agentPrompt } from "../guide/agent-prompt";
import CommandBlock from "../guide/command-block";
import { useUi } from "../runtime";
import googleMark from "./google-mark.svg?url";
import "./sign-in-landing.css";

type LandingProps = {
  instance?: PublicInstance;
  base: string;
  loginUrl: string;
  guestUrl?: string;
};

function AgentSetup({ base, google }: { base: string; google: boolean }) {
  const { t, siteName, Link } = useUi();
  const instructions = google
    ? t("When it shows an approval link, open it and sign in with Google to connect the agent.")
    : t("When it shows an approval link, open it and sign in to connect the agent.");
  return <div className="agent-setup" aria-labelledby="signin-landing-agent-title">
    <h2 id="signin-landing-agent-title">{t("Or set up your agent first")}</h2>
    <ol>
      <li>{t("Paste this into Claude Code, Cursor, Codex or another agent that can read a URL.")}</li>
      <li>{instructions}</li>
    </ol>
    <CommandBlock copyLabel={t("Copy prompt for agent")} command={agentPrompt(base, t, siteName)} />
    <Link href="/for-agents#cli">{t("CLI / MCP connection →")}</Link>
  </div>;
}

export default function SignInLanding({ instance, base, loginUrl, guestUrl }: LandingProps) {
  const { siteName, t } = useUi();
  const google = instance?.signInProvider === "google";
  const domains = instance?.signInDomains;
  const introduction = domains?.length
    ? t("Sign in with your {domain} account to see the artifacts your team shares.", { domain: domains.join(", ") })
    : t("Sign in to see the artifacts shared with you.");

  return <div className="sign-in">
    <FocusCard title={siteName} titleId="signin-landing-title" description={introduction}>
      <div className="sign-in-options">
        <ButtonLink data-sign-in="team" href={loginUrl} size="lg">
          {google && <img alt="" width={16} height={16} src={googleMark} />}
          {google ? t("Continue with Google") : t("Sign in")}
        </ButtonLink>
        {guestUrl && <p>
          <a data-sign-in="guest" href={guestUrl}>{t("Not on the team? Sign in as a guest")}</a>
          {" "}{t("to open artifacts shared with your e-mail.")}
        </p>}
        <p>{t("Got a passcode link? Open it directly; no account needed.")}</p>
      </div>
      <AgentSetup google={google} base={base} />
    </FocusCard>
  </div>;
}
