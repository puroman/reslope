import { bindArtifactHost } from "@reslope/artifact-host";
import { AUTH_CHANGE_KEY } from "@reslope/ui/account/session-change";
import { translator } from "./i18n";
import { offlineHost, savedCopy, sessionMarker, shortcut, unlockCopy } from "./launch-copy";

const t = translator("en");

async function start() {
  const { address, target } = shortcut();
  const record = await savedCopy(address);
  if (!record || record.disabled) return;
  const marker = sessionMarker();
  if (record.session !== marker) return;
  const main = document.querySelector("main")!;
  const form = document.createElement("form"), password = document.createElement("input"), submit = document.createElement("button");
  const status = document.querySelector("p")!;
  password.type = "password";
  password.autocomplete = "off";
  password.required = true;
  password.maxLength = 256;
  password.placeholder = t("Offline passphrase");
  password.setAttribute("aria-label", password.placeholder);
  submit.textContent = t("Unlock offline");
  form.append(password, submit);
  main.prepend(form);
  let epoch = 0;
  let host: ReturnType<typeof bindArtifactHost> | undefined;
  const lock = () => {
    epoch++;
    host?.dispose();
    host = undefined;
    document.querySelector("iframe")?.remove();
    form.hidden = false;
    password.value = "";
    status.textContent = t("Unlock to work on this device. Reconnect and unlock online to sync.");
  };
  lock();
  window.addEventListener("pagehide", lock);
  document.addEventListener("visibilitychange", () => { if (document.hidden) lock(); });
  window.addEventListener("storage", event => { if (!event.key || event.key === AUTH_CHANGE_KEY) lock(); });
  window.addEventListener("online", () => { lock(); location.reload(); });
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || document.hidden) return;
    const attempt = epoch;
    submit.disabled = true;
    try {
      const opened = unlockCopy(record, password.value, address, marker);
      password.value = "";
      const { copy, protection } = await opened;
      const current = await savedCopy(address);
      if (current?.disabled || attempt !== epoch || document.hidden || sessionMarker() !== marker || current?.salt.join(".") !== protection.id) return;
      const frame = document.createElement("iframe");
      frame.title = t("Offline app");
      frame.setAttribute("sandbox", "allow-scripts allow-forms");
      frame.referrerPolicy = "no-referrer";
      frame.srcdoc = copy.html;
      host = bindArtifactHost(frame, {
        slug: copy.slug, account: copy.account, binding: copy.binding, versionId: copy.versionId,
        local: { offline: true, protection, basePath: new URL(target.server).pathname.replace(/\/$/, ""), siteId: target.id,
          changed(state) { if (state === "pending") status.textContent = t("Saved on this device. Unlock online to sync."); } },
      }, offlineHost(copy) as typeof fetch);
      form.hidden = true;
      status.textContent = t("Offline copy. Unlock online to sync.");
      document.body.append(frame);
    } catch {
      status.textContent = t("Could not unlock. Check your passphrase or reconnect.");
    } finally { submit.disabled = false; }
  };
}

void start().catch(() => { /* Keep the generic retry page if local access is unavailable. */ });
