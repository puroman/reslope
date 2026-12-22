import { connectorOAuthProvider, type CapabilityDeclaration } from "@reslope/contracts/capabilities";
import type { Translator } from "@reslope/contracts/i18n";

type Declaration = NonNullable<CapabilityDeclaration["connectors"]>[string];
type ConnectorRequest = Declaration["requests"][string];
export type ConnectorState = "needs_key" | "live" | "needs_approval" | "stopped";
export type LiveConnector = {
  name: string;
  declaration: Declaration;
  host: string;
  state: ConnectorState;
  hint: string | null;
  addedBy: string | null;
  addedAt: number | null;
  stoppedReason: string | null;
  lastRunAt: number | null;
  lastResult: string | null;
};
export type LiveStatus = { declarationHash: string; connectors: LiveConnector[] };
export type AuthorizationResults = { google?: string | null; linear?: string | null };
export type Tone = "neutral" | "success" | "warning" | "danger";
export type Note = { tone: Tone; text: string };

const SERVICES: Record<Exclude<Declaration["type"], "http">, string> = {
  posthog: "PostHog", anthropic: "Anthropic", openai: "OpenAI", revenuecat: "RevenueCat", stripe: "Stripe",
  linear: "Linear", github: "GitHub", sentry: "Sentry", notion: "Notion", slack: "Slack", google_docs: "Google Docs",
};
const KEY_ADVICE: Record<Exclude<Declaration["type"], "google_docs">, string> = {
  posthog: "Use a key with only Endpoint: Read.",
  revenuecat: "Use a RevenueCat v2 secret key with read permissions for the selected project.",
  stripe: "Use a restricted Stripe key with Read for the requested resources.",
  linear: "Use a Linear personal key with Read access to the selected teams.",
  github: "Use a fine-grained GitHub token with read access to the selected repositories.",
  sentry: "Use a Sentry integration token with the read scopes for these requests.",
  notion: "Use a Notion integration with Read content and access to the selected pages.",
  slack: "Use a Slack bot token with the read scopes for the selected conversations or resources.",
  anthropic: "Use an Anthropic API key from a dedicated workspace.",
  openai: "Use a restricted OpenAI project key with write access to Chat Completions.",
  http: "Use a read-only key issued by the confirmed host.",
};

/** The words of a connector that runs with a pasted key, and of the two that run with a sign-in at their provider. */
const KEY = {
  needed: "1 key needed. Until then the page shows the data it already has.",
  changed: "Stopped. A new version changed what your key runs.",
  end: "Remove key", endTitle: "Remove the {service} key?", endFailed: "Could not remove the key. Try again.",
  endDetail: "Runs stop until a key is added again. The page keeps the data it already has.",
  ended: "Key removed. Nothing runs until a new key is added.",
};
const OAUTH = {
  google: {
    authorize: ["https://accounts.google.com", "/o/oauth2/v2/auth"],
    needed: "Connect Google to refresh this artifact.", changed: "Paused. A new version changed the Google Docs connector.",
    connect: "Connect Google", reconnect: "Reconnect Google", connected: "Google connected. The first refresh is scheduled.",
    canceled: "Google authorization was canceled. You can try again.", failed: "Could not connect Google. Try again.",
    unavailable: "Google Docs is unavailable on this server. Ask an operator to configure it.",
    scope: "Google asks for read-only access to your Google Docs. This connector reads the documents listed above.",
    expired: "Google authorization expired or was revoked. Reconnect Google.",
    end: "Disconnect Google", endTitle: "Disconnect Google?", endFailed: "Could not disconnect Google. Try again.",
    endDetail: "This artifact stops refreshing and keeps its imported data. To revoke access across all artifacts, remove the app in your Google Account connections.",
    ended: "Google disconnected.",
  },
  linear: {
    authorize: ["https://linear.app", "/oauth/authorize"],
    needed: "Connect Linear to refresh this artifact.", changed: "Paused. A new version changed the Linear connector.",
    connect: "Connect Linear", reconnect: "Reconnect Linear", connected: "Linear connected. The first refresh is scheduled.",
    canceled: "Linear authorization was canceled. You can try again.", failed: "Could not connect Linear. Try again.",
    unavailable: "Linear is unavailable on this server. Ask an operator to configure it.",
    scope: "Linear asks for read-only access. This connector reads issues from the projects listed above.",
    expired: "Linear authorization expired or was revoked. Reconnect Linear.",
    end: "Disconnect Linear", endTitle: "Disconnect Linear?", endFailed: "Could not disconnect Linear. Try again.",
    endDetail: "This artifact stops refreshing and keeps its imported data.",
    ended: "Linear disconnected.",
  },
} as const;
export type Provider = keyof typeof OAUTH;

export const keyAdvice = ({ type }: Declaration) => type === "google_docs" ? "" : KEY_ADVICE[type];
export function wordsFor(declaration: Declaration) {
  const provider = connectorOAuthProvider(declaration);
  return { ...KEY, ...(provider && OAUTH[provider]) };
}
export const oauthFor = (declaration: Declaration) => {
  const provider = connectorOAuthProvider(declaration);
  return provider && { provider, ...OAUTH[provider] };
};

/** A model runs on its schedule only, because each run costs money. */
export const runsModel = ({ type }: Declaration) => type === "anthropic" || type === "openai";
export const serviceName = ({ declaration, host }: LiveConnector) => declaration.type === "http" ? host : SERVICES[declaration.type];
/** A key for an arbitrary host needs a confirmation, which stands for exactly this version, connector and host. */
export const hostQuestion = ({ declaration, name, host }: LiveConnector, declarationHash: string) =>
  declaration.type === "http" ? JSON.stringify([declarationHash, name, host]) : undefined;

/** The provider's own sign-in page, or null for any other address. */
export function authorizationPage(address: unknown, provider: Provider): string | null {
  if (typeof address !== "string" || !URL.canParse(address)) return null;
  const { origin, pathname, username, password, hash, href } = new URL(address);
  const [host, path] = OAUTH[provider].authorize;
  return origin === host && pathname === path && !username && !password && !hash ? href : null;
}

export function authorizationNotes(results: AuthorizationResults): Note[] {
  const notes: Note[] = Object.values(results).includes("changed")
    ? [{ tone: "warning", text: "This connector changed while the panel was open. Check it and try again." }] : [];
  const tones = { connected: "success", canceled: "neutral", failed: "danger" } as const;
  for (const provider of ["google", "linear"] as const) {
    const result = results[provider];
    if (result === "connected" || result === "canceled" || result === "failed") notes.push({ tone: tones[result], text: OAUTH[provider][result] });
  }
  return notes;
}

/** Why the server did not run a connector, in words. */
export function runProblem(status: number, retryAfter: string | null, { declaration }: LiveConnector, test: boolean, t: Translator): Note | undefined {
  if (status >= 200 && status < 300) return;
  if (status === 404) return { tone: "neutral", text: t(test ? "The key is saved. Test runs are not available on this server yet." : "Run now is not available on this server yet.") };
  if (status === 429) {
    const seconds = Math.ceil(Number(retryAfter));
    return { tone: "warning", text: seconds > 0 && Number.isFinite(seconds) ? t("Runs start at most once a minute. Try again in {seconds} s.", { seconds })
      : t("Runs start at most once a minute. Try again shortly.") };
  }
  return { tone: "danger", text: t(declaration.type === "google_docs"
    ? "Google Docs refresh failed. Check the connection and make sure the connected account can open the listed documents."
    : "The run did not complete. Check the state above and try again.") };
}

export function intervalLabel(every: string, t: Translator) {
  const count = Number(every.slice(0, -1));
  const [one, many] = { m: ["every minute", "every {count} minutes"], h: ["every hour", "every {count} hours"] }[every.slice(-1)] ?? ["every day", "every {count} days"];
  return count === 1 ? t(one) : t(many, { count });
}

/** Each request with where its answer goes and everything it sends, for a person to review. */
export function requestRows({ type, requests }: Declaration, t: Translator) {
  return Object.entries(requests).map(([name, request]) => ({
    name, label: type === "posthog" && "endpoint" in request ? request.endpoint : name,
    into: typeof request.into === "string" ? request.into : request.into.collection,
    details: [...(typeof request.into === "string" ? [] : [["Output document key", request.into.key]]), ...sent(request)].map(([label, value]) => [t(label), value]),
  }));
}
function sent(request: ConnectorRequest): string[][] {
  const pretty = (value: unknown) => JSON.stringify(value, null, 2);
  if ("model" in request) return [["Model", request.model], ["Prompt", request.prompt],
    ...(request.inputs?.length ? [["Input documents", request.inputs.join(", ")]] : []), ["Maximum output tokens", String(request.max_tokens)]];
  if ("endpoint" in request) return request.variables ? [["Endpoint variables", pretty(request.variables)]] : [];
  if ("project" in request) return [["Linear project", request.project], ...(request.fields ? [["Fields to store", request.fields.join(", ")]] : [])];
  if ("documentId" in request) return [["Google Docs document ID", request.documentId]];
  if ("post" in request) return [["HTTP request", `POST ${request.post}`], ["Request body", pretty(request.body)]];
  const query = new URLSearchParams(Object.entries(request.query ?? {}).map(([key, value]) => [key, String(value)]));
  return [["HTTP request", `GET ${request.get}${query.size ? `?${query}` : ""}`], ...("keep" in request ? [["Fields to store", request.keep.join(", ")]] : [])];
}
