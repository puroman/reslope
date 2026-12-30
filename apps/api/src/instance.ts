import { publicInstance } from "@reslope/core/instance";
import { API_VERSION } from "@reslope/contracts/api-paths";
import { featureNames } from "@reslope/contracts/features";
import { config } from "@/lib/config";
import { release } from "@/lib/release";
import { policy } from "@/lib/settings";
import { outsidersMaySignIn } from "@/lib/sign-in-policy";

export function readInstance(): Response {
  const signInEnabled = config.oidcEnabled && Boolean(config.publicUrl);
  return Response.json({ ...publicInstance({
    displayName: config.instanceDisplayName,
    illustratedCovers: policy.illustratedCovers,
    analytics: {
      ...(config.posthogKey && config.posthogBrowser && { posthog: { apiKey: config.posthogKey, host: config.posthogHost } }),
    },
    signInEnabled,
    ...(signInEnabled && {
      signInDomains: [...config.allowedEmailDomains],
      signInProvider: /accounts\.google\.com/.test(config.oidc.issuer) ? "google" : undefined,
    }),
    guestSignInEnabled: signInEnabled && outsidersMaySignIn(),
  }), apiVersions: [API_VERSION], release, features: featureNames });
}
