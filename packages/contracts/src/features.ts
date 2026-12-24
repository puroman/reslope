/**
 * What this server can do beyond 0.3.0, by name. `GET /api/v1/instance` lists the names, and an app asks for one
 * before it offers what needs it. Each line says what a client may rely on. Add a name together with a new address
 * that an app calls. Within v1 never remove a name or change its meaning. docs/API.md has the same table.
 */
export const serverFeatures = {
  "app-session": "`POST /api/v1/auth/app-session` opens a web session for the built-in client `reslope-app`, which signs in through the browser and returns to `127.0.0.1` or `[::1]`",
  "comments-overview": "`GET /api/v1/artifacts/<slug>/comments/overview` says where all open threads are, and the totals",
} as const;

export type ServerFeature = keyof typeof serverFeatures;

/** The names as the server sends them. */
export const featureNames = Object.keys(serverFeatures).sort();
