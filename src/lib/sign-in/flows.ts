import { completion, loginMode } from "./cookies";

export class OidcError extends Error {
  name = "OidcError";
  constructor(message: string, readonly statusCode = 400) { super(message); }
}
export class SilentLoginFailure extends OidcError {
  constructor(readonly returnTo: string) { super("No automatic session was created"); }
}

export function safeReturnTo(value?: string | null) {
  if (!value || /[\u0000-\u0020\u007f\\]/.test(value)) return "/";
  const origin = "https://placeholder.invalid";
  const parsed = URL.parse(value, origin);
  if (parsed?.origin !== origin || parsed.pathname.startsWith("//")) return "/";
  return parsed.pathname + parsed.search + parsed.hash;
}

const destinations = new WeakMap<object, string>();
export function rememberLoginFailureTarget(error: unknown, path: string) {
  if (error instanceof Object) destinations.set(error, safeReturnTo(path));
}
export function loginFailureTarget(error: unknown) {
  return error instanceof Object ? destinations.get(error) ?? "/" : "/";
}

type Flow = { flowId: string; nonce: string; verifier: string; returnTo: string; expiresAt: number };
type Provider = {
  createOidcFlow(flow: Flow): Promise<void>;
  consumeOidcFlow(id: string, time: number): Promise<Flow | null>;
  now(): number;
  secret(size: number): string;
  hash(text: string): string;
  challenge(verifier: string): string;
  equal(a: string, b: string): boolean;
  callback(): string;
  exchange(code: string, verifier: string, callback: string): Promise<Record<string, unknown>>;
  refusal(email: string | null, verified: boolean, silent: boolean): string | null;
};

export const lifetime = 600;
const text = (field: unknown) => typeof field === "string" ? field : null;

export function flows(provider: Provider) {
  const expires = () => provider.now() + lifetime * 1000;
  const spend = (key: string) => provider.consumeOidcFlow(key, provider.now());

  async function start(returnTo: string, silent: boolean, switchAccount: boolean) {
    const redirect_uri = provider.callback();
    const prefix = silent ? "silent." : switchAccount ? "switch." : "";
    const state = [prefix + provider.secret(32), provider.hash(redirect_uri)].join(".");
    const verifier = provider.secret(32), nonce = provider.secret(16);
    await provider.createOidcFlow({ returnTo, verifier, nonce, flowId: state, expiresAt: expires() });
    // A manual action can cancel a silent login while the provider answers.
    if (silent) await provider.createOidcFlow({
      flowId: completion(state), returnTo: "/", nonce: "", verifier: "", expiresAt: expires(),
    });
    return { redirect_uri, state, nonce, code_challenge: provider.challenge(verifier), code_challenge_method: "S256" };
  }

  async function finish(state: string, saved: string | null, code: string, optedOut: boolean) {
    if (!state || !saved) throw new OidcError("Sign-in state is missing from the browser or callback");
    if (!provider.equal(saved, state)) throw new OidcError("The callback state does not match this browser");
    const callback = provider.callback();
    if (!state.endsWith("." + provider.hash(callback))) throw new OidcError("The callback does not match the address used to sign in");
    const flow = await spend(state);
    if (!flow) throw new OidcError("This login expired or was already used");
    const mode = loginMode(state), silent = mode === "silent", returnTo = safeReturnTo(flow.returnTo);
    try {
      if (!code || (silent && optedOut)) throw new OidcError("The sign-in request was cancelled");
      const data = await provider.exchange(code, flow.verifier, callback);
      if (typeof data.nonce !== "string" || !provider.equal(flow.nonce, data.nonce)) throw new OidcError("Invalid sign-in nonce");
      if (typeof data.sub !== "string" || !data.sub) throw new OidcError("An ID token must identify its subject");
      if (silent && !await spend(completion(state))) throw new SilentLoginFailure(returnTo);
      const emailVerified = data.email_verified === true, email = text(data.email);
      const refusal = provider.refusal(email, emailVerified, silent);
      if (refusal) throw new OidcError(refusal);
      const publicDisplayName = text(data.name);
      return {
        returnTo, silent, switchAccount: mode === "switch", subject: data.sub,
        emailVerified, email: emailVerified ? email : null, sid: text(data.sid), avatarUrl: text(data.picture),
        publicDisplayName, displayName: publicDisplayName ?? text(data.preferred_username),
      };
    } catch (error) {
      if (silent) {
        await spend(completion(state));
        throw new SilentLoginFailure(returnTo);
      }
      rememberLoginFailureTarget(error, returnTo);
      throw error;
    }
  }

  return { start, finish };
}
