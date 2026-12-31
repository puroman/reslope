// Only the public homepage participates. Local previews and self-hosted copies stay offline.
(() => {
  const token = document.currentScript.dataset.project;
  if (!token || location.origin !== "https://reslope.dev" || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;

  const script = document.createElement("script");
  script.src = "https://clear.reslope.dev/static/array.js";
  script.referrerPolicy = "no-referrer";
  script.onload = () => {
    window.posthog?.init(token, {
      api_host: "https://clear.reslope.dev",
      ui_host: "https://eu.posthog.com",
      cookieless_mode: "always",
      person_profiles: "never",
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      disable_remote_config: true,
      save_campaign_params: false,
      save_referrer: false,
      // Exclude query strings, fragments, and the visitor's previous URL.
      before_send(event) {
        if (event?.event !== "$pageview") return null;
        event.properties.$current_url = location.origin + location.pathname;
        delete event.properties.$referrer;
        return event;
      },
    });
  };
  document.head.append(script);
})();
