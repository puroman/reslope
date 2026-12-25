/** `reslope server info`: what a server says about itself, and whether it is up and ready. Never sends a token. */
import { reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { Health, ServerInstance } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT } from "./outcome.js";

const words = (value: unknown) => Array.isArray(value) ? value.filter(word => typeof word === "string") : [];
const word = (value: unknown) => typeof value === "string" && value ? value : null;
/** The server sends more, for the website. */
const infoView = (baseUrl: string, { displayName, release, signInEnabled, signInProvider, signInDomains, guestSignInEnabled, features }: ServerInstance) => ({
  baseUrl, name: word(displayName), version: word(release),
  signIn: { enabled: signInEnabled === true, provider: word(signInProvider), domains: words(signInDomains), guests: guestSignInEnabled === true },
  features: words(features),
});
type Info = ReturnType<typeof infoView>;
function signInText({ enabled, provider, domains, guests }: Info["signIn"]) {
  if (!enabled) return t("Sign-in: not set up");
  return [t(provider === "google" ? "Sign-in: with Google" : "Sign-in: in the browser"), ...domains.length ? [t("accounts of {domains}", { domains: domains.join(", ") })] : [], ...guests ? [t("others as guests")] : []].join(", ");
}

/** Only an answer in the server's own words, or an error of it or of the gateway before it, says something about the server. */
function judge({ url, status, says }: Health, good: string) {
  const result = status === 200 && says === good ? "ok" as const : status !== null && status >= 500 ? "failed" as const : "unreachable" as const;
  return { url, result, status };
}
const checkText = ({ url, result, status }: ReturnType<typeof judge>, ok: string, failed: string) => result === "ok" ? t(ok) : result === "failed" ? t(failed, { url, status: status! })
  : t("{url} is not reachable from here. Many servers keep it closed to the outside, so this does not mean that the server is down.", { url });

export function serverInfo({ program, io, base, make, emit }: Session) {
  const server = program.command("server").description(t("What the server says about itself"));
  reads(server.command("info")).description(t("Show the name, version, ways to sign in and features of the server. Works without signing in, and sends no token"))
    .option("--check", t("also ask whether it is up (/healthz) and ready (/readyz)"))
    .addHelpText("after", t("With --check the exit code is 0 only if both answer well, otherwise 1. Both are at the root of the host, also for a server with a path in its address. \"Not reachable from here\" is not \"down\": a gateway can keep them for itself."))
    .action(async ({ check }: { check?: true }) => {
      const c = make(base(), null), checks = check && await Promise.all([c.health("healthz"), c.health("readyz")]).then(([up, ready]) => ({ up: judge(up, "ok"), ready: judge(ready, "ready") }));
      const texts = checks ? [checkText(checks.up, "Up: yes", "The server is not up: {url} answers with HTTP {status}."), checkText(checks.ready, "Ready: yes", "The server is not ready: {url} answers with HTTP {status}.")] : [];
      const problems = checks ? texts.filter((_, i) => [checks.up, checks.ready][i].result !== "ok") : [];
      const found = await c.instance().catch(error => {
        const status = answer(error)?.status, reason = status === undefined ? describe(error).message : "HTTP " + status;
        throw new CliError([t("{base} did not answer as a Reslope server: {reason}", { base: c.baseUrl, reason }), ...problems].join("\n"), EXIT.failed, { cause: error, code: "not_reachable", denied: false });
      });
      const info = infoView(c.baseUrl, found), { name, version, signIn, features } = info;
      emit({ ...info, checks }, () => [`${name ?? "?"}  ${c.baseUrl}`, t("Version: {version}", { version: version ?? t("not stated") }), signInText(signIn),
        t("Features: {features}", { features: features.join(", ") || t("none") }), ...texts.filter(text => !problems.includes(text))].forEach(line => io.out(oneLine(line))));
      if (checks && problems.length) throw new CliError(problems.join("\n"), EXIT.failed, { code: [checks.up, checks.ready].some(({ result }) => result === "failed") ? "not_ready" : "not_reachable" });
    });
}
