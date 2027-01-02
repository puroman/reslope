// Requests of the web app that no server answers, so the contracts cannot describe them.
// The parity check counts them with the permanent exceptions of the contracts.
const app = (operation, path, reason) => ({ operation, method: "GET", path, category: "browser-redirect", reason });

export const webExceptions = [
  app("signOutInDesktopApp", "/api/desktop/sign-out", "The desktop app catches this navigation to sign out its own window. It never reaches a server."),
  app("openShortcutWindow", "/api/desktop/create-shortcut", "The desktop app catches this navigation to open its shortcut window. It never reaches a server."),
  app("openMoveWindow", "/api/desktop/move", "The desktop app catches this navigation to open its move window. It never reaches a server."),
  { operation: "probeAppSession", method: "GET", path: "/api/v1/auth/app-session", category: "protocol",
    reason: "Tells servers up to 0.3.2 apart by their 405 or 404. The address has only a POST operation." },
  { operation: "askInternalSites", method: "GET", path: "/internal/sites/{question}", category: "protocol",
    reason: "The web server asks the API on a private port what a host name shows. Nobody outside can reach it, and agents use the operations of Sites." },
].map(({ category, reason, ...entry }) => ({ file: "scripts/web-exceptions.mjs", security: [], ...entry, agent: { permanent: { category, reason } } }));
