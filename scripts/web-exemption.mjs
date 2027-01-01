export const webExemption = {
  issue: 1260, expires: "2027-04-01", reason: "Web requests without contract operations",
  routes: [
    "GET /api/auth/login", "GET /api/desktop/sign-out", "GET /api/desktop/create-shortcut", "GET /api/desktop/move",
    "GET /api/preview/{}", "GET /s/{}/og-image.png", "GET /v/{}/og-image.png", "GET /for-agents.md",
    "GET /api/v1/auth/app-session", // Compatibility probe expects 405 from POST-only servers.
    "GET /internal/sites/{}", // The web server asks the API on a private port. Nobody outside can.
    "POST /api/v1/artifacts/{}/data/runtime", "POST /api/v1/artifacts/{}/data/personal",
  ],
};
