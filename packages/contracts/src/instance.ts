import { themes, type InstanceTheme } from "./look.mjs";
export { isInstanceMark } from "./portable/mark";

export function isInstanceColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function isInstanceTheme(value: unknown): value is InstanceTheme {
  return typeof value === "string" && Object.hasOwn(themes, value);
}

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
  /** The sign of the installation: an SVG path in a box of 24 by 24. Without it the app shows its own. */
  mark?: string;
  /** Six-digit sRGB accent and the temperature of the neutral colors. */
  color?: string;
  theme?: InstanceTheme;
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
