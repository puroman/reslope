import { SITE_NAME } from "@reslope/contracts/brand-card";
import { browserAnalytics, type PublicInstance } from "@reslope/contracts/instance";

export function publicInstance(profile: Partial<PublicInstance>): PublicInstance {
  const analytics = browserAnalytics(profile.analytics);
  return {
    displayName: profile.displayName?.trim() || SITE_NAME,
    ...(profile.color && { color: profile.color }),
    ...(profile.theme && { theme: profile.theme }),
    ...(profile.mark && { mark: profile.mark }),
    ...(analytics ? { analytics } : {}),
    ...(profile.signInEnabled === undefined ? {} : { signInEnabled: profile.signInEnabled }),
    ...(profile.signInDomains?.length ? { signInDomains: [...profile.signInDomains] } : {}),
    ...(profile.signInProvider === "google" ? { signInProvider: "google" as const } : {}),
    ...(profile.guestSignInEnabled === undefined ? {} : { guestSignInEnabled: profile.guestSignInEnabled }),
  };
}
