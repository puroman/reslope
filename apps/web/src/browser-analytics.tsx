import { useEffect, useRef } from "react";
import type { BrowserAnalytics } from "@reslope/contracts/instance";
import { scrubEvent } from "@reslope/ui/analytics/posthog";
import { useWorkspaceAccount } from "./use-workspace-account";

type PostHogClient = typeof import("posthog-js").default;
let loading: Promise<PostHogClient | null> | undefined;

function loadPostHog(apiKey: string, host: string, basePath: string) {
  loading ??= import("posthog-js").then(({ default: posthog }) => {
    const origin = window.location.origin;
    posthog.init(apiKey, {
      api_host: host,
      person_profiles: "identified_only",
      capture_pageview: "history_change",
      capture_pageleave: false,
      autocapture: false,
      rageclick: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_exceptions: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      mask_all_text: true,
      respect_dnt: true,
      // No cookie: PostHog would set one for the whole domain, where other sites can read and replace it.
      persistence: "localStorage",
      cross_subdomain_cookie: false,
      before_send: event => scrubEvent(event, origin, basePath),
    });
    return posthog;
  }).catch(() => null);
  return loading;
}

export function BrowserAnalyticsMount({ analytics, basePath, signInEnabled }: {
  analytics: BrowserAnalytics; basePath: string; signInEnabled: boolean;
}) {
  const { account } = useWorkspaceAccount(signInEnabled);
  const userId = account.user?.id ?? null;
  const { posthog } = analytics;
  const apiKey = posthog?.apiKey;
  const host = posthog?.host;
  const identifiedAs = useRef<string | null>(null);

  useEffect(() => {
    if (!apiKey || !host) return;
    void loadPostHog(apiKey, host, basePath);
  }, [apiKey, host, basePath]);

  useEffect(() => {
    if (!apiKey || !host || account.loading || account.error) return;
    let active = true;
    void loadPostHog(apiKey, host, basePath).then(client => {
      if (!active || !client) return;
      try {
        if (userId && identifiedAs.current !== userId) client.identify(userId);
        if (!userId && (identifiedAs.current || client.get_property("$user_state") === "identified")) client.reset();
        identifiedAs.current = userId;
      } catch { /* Analytics never prevents use of the application. */ }
    });
    return () => { active = false; };
  }, [apiKey, host, basePath, account.loading, account.error, userId]);

  return null;
}
