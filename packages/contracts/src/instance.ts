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

/** The entries of a list that look as they should, or nothing if a server sent no list. */
function entries(value: unknown, pattern: RegExp) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && pattern.test(entry)) : undefined;
}

/** What a server says about itself. An app shows the release to people, so a sentence must not pass as one. */
export function serverVersion(data: { apiVersions?: unknown; release?: unknown; features?: unknown }): Pick<PublicInstance, "apiVersions" | "release" | "features"> {
  const apiVersions = entries(data.apiVersions, /^\d{1,4}$/);
  const features = entries(data.features, /^(?=.{1,64}$)[a-z\d]+(?:-[a-z\d]+)*$/);
  return {
    ...(apiVersions && { apiVersions }),
    ...(typeof data.release === "string" && /^\d{1,5}(?:\.\d{1,5}){2}(?:-[a-z]{1,10}(?:\.\d{1,5})?)?$/.test(data.release) && { release: data.release }),
    ...(features && { features }),
  };
}

export interface PublicInstance {
  displayName: string;
  /** The versions of the API, as in /api/v1. */
  apiVersions?: string[];
  /** For people to read. Never compare it: ask for a feature instead. Missing up to 0.3.2. */
  release?: string;
  /** Names from `@reslope/contracts/features`, and from newer servers also others. Missing up to 0.3.2. */
  features?: string[];
  analytics?: BrowserAnalytics;
  signInEnabled?: boolean;
  guestSignInEnabled?: boolean;
  signInDomains?: string[];
  signInProvider?: "google";
}
