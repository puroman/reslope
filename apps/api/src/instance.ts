import { publicInstance } from "@reslope/core/instance";
import { API_VERSION } from "@reslope/contracts/api-paths";
import { config } from "@/lib/config";
import { outsidersMaySignIn } from "@/lib/sign-in-policy";

export function readInstance(): Response {
  const signInEnabled = config.oidcEnabled && Boolean(config.publicUrl);
  return Response.json({ ...publicInstance({
    displayName: config.instanceDisplayName,
    analytics: {
      ...(config.posthogKey && config.posthogBrowser && { posthog: { apiKey: config.posthogKey, host: config.posthogHost } }),
    },
    signInEnabled,
    ...(signInEnabled && {
      signInDomains: [...config.allowedEmailDomains],
      signInProvider: /accounts\.google\.com/.test(config.oidc.issuer) ? "google" : undefined,
    }),
    guestSignInEnabled: signInEnabled && outsidersMaySignIn(),
  }), apiVersions: [API_VERSION] });
}
