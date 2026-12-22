export type BrowserAnalytics = {
  posthog?: { apiKey: string; host: string };
};

export function browserAnalytics(value: unknown): BrowserAnalytics | undefined {
  if (!value || typeof value !== "object") return;
  const { posthog } = value as BrowserAnalytics;
  const analytics: BrowserAnalytics = {};
  if (typeof posthog?.apiKey === "string" && /^phc_[A-Za-z0-9_-]+$/.test(posthog.apiKey) && typeof posthog.host === "string") {
    try {
      const url = new URL(posthog.host);
      if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
        analytics.posthog = { apiKey: posthog.apiKey, host: url.origin };
      }
    } catch { /* Invalid optional analytics configuration is disabled. */ }
  }
  return analytics.posthog ? analytics : undefined;
}

export interface PublicInstance {
  displayName: string;
  analytics?: BrowserAnalytics;
  signInEnabled?: boolean;
  guestSignInEnabled?: boolean;
  signInDomains?: string[];
  signInProvider?: "google";
}
