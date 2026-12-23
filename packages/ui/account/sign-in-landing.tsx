import type { PublicInstance } from "@reslope/contracts/instance";
import { cn } from "../cn";
import { ButtonLink, FocusCard } from "../design";
import { smallText, touchLink } from "../design/control-classes";
import { agentPrompt } from "../guide/agent-prompt";
import CommandBlock from "../guide/command-block";
import { useUi } from "../runtime";
import googleMark from "./google-mark.svg?url";

const block = cn(smallText, "grid w-full gap-3 text-(--color-text-secondary) [&_:is(p,h2,ol)]:m-0");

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
  return <div className={cn(block, "border-t border-border pt-4 text-start")} aria-labelledby="signin-landing-agent-title">
    <h2 className="text-base/6 font-medium text-foreground sm:text-sm/5" id="signin-landing-agent-title">{t("Or set up your agent first")}</h2>
    <ol className="grid gap-1 ps-5">
      <li>{t("Paste this into Claude Code, Cursor, Codex or another agent that can read a URL.")}</li>
      <li>{instructions}</li>
    </ol>
    <CommandBlock copyLabel={t("Copy prompt for agent")} command={agentPrompt(base, t, siteName)} />
    <Link className={cn(touchLink, "justify-self-start")} href="/for-agents#cli">{t("CLI / MCP connection →")}</Link>
  </div>;
}

export default function SignInLanding({ instance, base, loginUrl, guestUrl }: LandingProps) {
  const { siteName, t } = useUi();
  const google = instance?.signInProvider === "google";
  const domains = instance?.signInDomains;
  const introduction = domains?.length
    ? t("Sign in with your {domain} account to see the artifacts your team shares.", { domain: domains.join(", ") })
    : t("Sign in to see the artifacts shared with you.");

  return <div className="[--focus-height:calc(100dvh-var(--workspace-header-height)-4rem)]">
    <FocusCard title={siteName} titleId="signin-landing-title" description={introduction}>
      <div className={block}>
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
