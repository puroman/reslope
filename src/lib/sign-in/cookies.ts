export const day = 86_400;
export const idle = 30 * day;
export function names(secure: boolean) {
  const prefix = secure ? "__Host-" : "";
  return {
    session: prefix + "reslope_session", automatic: prefix + "reslope_sso_session",
    anonymous: prefix + "reslope_anon", like: prefix + "reslope_like",
    optOut: prefix + "reslope_sso_opt_out", retry: prefix + "reslope_sso_retry", flow: prefix + "oidc_flow",
  };
}

export function previousNames(secure: boolean) {
  const prefix = secure ? "__Host-" : "";
  return {
    session: prefix + "ah_session", automatic: prefix + "ah_sso_session",
    anonymous: prefix + "ah_anon", like: prefix + "ah_like",
    optOut: prefix + "artifact_sso_opt_out", retry: prefix + "artifact_sso_retry",
  };
}

// Choose names before decoding. An empty, duplicate or malformed new cookie still blocks the old one.
export function browserCookies(secure: boolean, raw: string | null, read: (key: string) => string | null) {
  const current = names(secure), old = previousNames(secure);
  const present = new Set(raw?.split(";").map(pair => pair.trim().split("=", 1)[0]));
  const fresh = present.has(current.session) || present.has(current.automatic);
  const selected = fresh ? current : old;
  const sessions = [current.session, current.automatic, old.session, old.automatic];
  function lookup(key: "anonymous" | "like" | "optOut" | "retry") {
    const legacy = !present.has(current[key]) && present.has(old[key]);
    return { value: read(legacy ? old[key] : current[key]), legacy };
  }
  return {
    current, old, lookup, sessions,
    hasSession: sessions.some(name => present.has(name)),
    get explicit() { return read(selected.session); },
    get automatic() {
      if (present.has(selected.session) && read(selected.session) === null) return null;
      return read(selected.automatic);
    },
  };
}

export function cookie(secure: boolean, name: string, value: string, seconds: number, path = "/") {
  const fields = [name + "=" + encodeURIComponent(value), "Path=" + path, "HttpOnly", "SameSite=Lax", "Max-Age=" + seconds];
  if (secure) fields.push("Secure");
  return fields.join("; ");
}

export function loginMode(state: string) {
  if (state.startsWith("silent.")) return "silent";
  return state.startsWith("switch.") ? "switch" : "interactive";
}

export const completion = (state: string) => "silent-completion:" + state;
export function flowName(secure: boolean, silent: boolean, state: string, hash: (text: string) => string) {
  return names(secure).flow + (silent ? "_silent_" + hash(state) : "");
}
