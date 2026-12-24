import { useState, type ChangeEvent, type ReactNode } from "react";
import { SettingsPage, SettingsSection, SettingsRows, SettingsRow, Skeleton, Input, Select, Textarea, Chip, Button, Banner } from "../design";
import { useUi } from "../runtime";
import { useAdminData } from "./use-admin-data";
import { formatWhen, formatBytes } from "./format";
import { TagGroupSettings } from "./tag-group-settings";
import { PreviewKeySettings } from "./preview-key-settings";

type Setting = {
  key: string; value: string | number; kind: "enum" | "list" | "int"; options?: string[];
  env: string; envValue: string | number; source: "console" | "environment"; updatedAt: number | null;
};
type Reply = { settings: Setting[]; changed?: string[] };
const route = "/api/v1/admin/settings";
const groups: Record<string, Record<string, [label: string, help: string]>> = {
  "Access": {
    signInPolicy: ["Who can sign in", "Anyone: every account may sign in; outside the company domains it is a guest (sees only public and unlisted artifacts and ones shared with its e-mail, publishes private only). Allowed domains and e-mails only: company-domain members plus the domains and addresses below, which come in as guests; everyone else is refused, and existing sessions of anyone taken off the list stop working within a minute. Company domains are set by RESLOPE_ALLOWED_EMAIL_DOMAINS and are always members."],
    signInDomains: ["Sign-in: extra allowed domains", "Restricted mode only. Comma-separated domains (subdomains included) whose verified accounts may sign in as guests. Company domains need not be listed."],
    signInEmails: ["Sign-in: allowed e-mail addresses (exceptions)", "Restricted mode only. Exact verified addresses that may sign in as guests, separated by commas or new lines. Being invited to a share does not add anyone here."],
  },
  "Publishing": {
    createPolicy: ["Who can create sites", "open: anyone who can reach the service. login: signed-in accounts only. token: only scripts holding the API token."],
    defaultVisibility: ["New sites are", "public: listed and open to anyone. unlisted: open to anyone with the address. private: owner and collaborators only, until shared."],
    defaultViewerAccess: ["People who can open an artifact", "Can edit: signed-in people whom the main link admits can change the content, and each change is a new version. Can view: only the owner and people added as editors can. Guests never can. Workspaces and single artifacts can choose differently. Applies to existing artifacts too."],
    defaultComments: ["Comments on new artifacts", "The default for new artifacts, unless their owner or workspace chose one."],
    anonymousSites: ["Sites created without an account", "full: the creating browser owns the site (edit, share, delete). read-only: the browser can only open it; every other action asks for a sign-in, after which the site belongs to that account. Needs ownership enforcement."],
    anonSiteTtlDays: ["Unclaimed anonymous sites are removed after (days)", "0 = never. Counted from the last change; removal is an ordinary delete an administrator can undo within the retention window."],
  },
  "Storage and retention": {
    quotaSitesPerUser: ["Sites per account", "0 = unlimited."],
    quotaBytesPerUser: ["Storage per account (bytes)", "0 = unlimited. Published versions and current artifact data count."],
    quotaSitesPerAnon: ["Sites per anonymous browser", "0 = unlimited."],
    quotaBytesPerAnon: ["Storage per anonymous browser (bytes)", "0 = unlimited."],
    notificationRetentionDays: ["Notification retention (days)", "Expired notifications are deleted. Comments and discussion subscriptions are kept."],
    auditRetentionDays: ["Audit log retention (days)", "0 = keep forever. Applies to site, administrator and permission audit logs. Expired records are permanently deleted in maintenance batches; increasing retention cannot restore them."],
  },
  "Agent sign-in (OAuth)": {
    oauthClientHosts: ["MCP OAuth: hosts allowed to connect", "Comma-separated hostnames (subdomains included) that may identify themselves as an OAuth client or be redirected to; with a list set, only https redirects to these hosts pass. Empty: use the environment, which by default allows any public https host, loopback listeners and application schemes."],
    oauthDcr: ["MCP OAuth: dynamic client registration", "on: clients without a metadata document (Claude Code, Cursor, MCP Inspector) may register themselves at /oauth/register. off: only clients with a metadata document (ChatGPT) can connect."],
    oauthAppSchemes: ["MCP OAuth: additional application schemes", "URL schemes, comma-separated, admitted as return addresses on top of the reverse-domain shape and cursor / vscode / vscode-insiders — for example windsurf, zed. A redirect to a scheme opens whatever handles it on the person's computer, so add only editors you know."],
  },
};
const allKeys = new Set(Object.values(groups).flatMap(fields => Object.keys(fields)));
const options: Record<string, string> = { open: "Anyone", login: "Signed-in accounts", token: "API token only", full: "Owned by the creating browser", "read-only": "Read-only until signed in", public: "Public", unlisted: "Unlisted", private: "Private", edit: "Can edit", view: "Can view", on: "On", off: "Off", restricted: "Allowed domains and e-mails only" };

export default function AdminSettingsPage() {
  const { t, json, locale } = useUi();
  const { error, data, setData } = useAdminData<Reply>(route);
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [{ saving, message }, report] = useState<{ saving?: boolean; message?: string }>({});
  const dirty = Object.keys(changes).length !== 0;
  async function apply(values: Record<string, string | null>) {
    report({ saving: true });
    try {
      setData(await json<Reply>(route, { method: "PUT", body: { values } }));
      setChanges({});
      report({});
    } catch (cause) { report({ message: cause instanceof Error ? cause.message : String(cause) }); }
  }

  function control({ key, value, kind, options: choices }: Setting) {
    const onChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const next = event.target.value;
      setChanges(previous => ({ ...previous, [key]: next }));
    };
    const input = { value: changes[key] ?? String(value), onChange };
    if (kind === "int") return <Input type="number" {...input} min={0} step={1} />;
    if (kind === "enum") return <Select {...input}>{choices?.map(id => <option value={id} key={id}>{t(options[id] ?? id)}</option>)}</Select>;
    const list = { autoComplete: "off", spellCheck: false, onChange };
    if (key === "signInEmails") return <Textarea {...list} rows={4} placeholder={t("one address per line or comma-separated; empty = use the environment")}
      value={changes[key] ?? String(value).split(",").filter(Boolean).join("\n")} />;
    const hint = t("comma-separated; empty = use the environment");
    return <Input {...list} type="text" value={input.value} title={hint} placeholder={hint} />;
  }
  function field(row: Setting, [label, help] = [row.key, ""]) {
    const { key, updatedAt, env, envValue } = row;
    const local = row.source === "console";
    const origin = local ? t("Set from this console") : t("From the environment ({env}) or the built-in default", { env });
    const meta = <>
      <Chip title={origin} tone={local ? "success" : "neutral"}>{local ? t("console") : t("environment")}</Chip>
      {row.kind === "int" && key.startsWith("quotaBytes") && <span>{formatBytes(Number(changes[key] ?? row.value))}</span>}
      {local && <Button size="xs" variant="ghost" disabled={saving} onClick={() => void apply({ [key]: null })}
        title={t("Remove the console value; the environment ({env}) decides again: {value}", { env, value: String(envValue) })}>{t("Use environment")}</Button>}
    </>;
    const hint = help || updatedAt ? <>{help && t(help)}
      {!!updatedAt && <span className="block">{t("Changed {when}", { when: formatWhen(updatedAt, locale) })}</span>}
    </> : undefined;
    return <SettingsRow label={t(label)} id={"set-" + key} key={key} meta={meta} hint={hint}>{control(row)}</SettingsRow>;
  }
  const section = (name: string, rows: ReactNode[], key = name) => rows.length > 0 &&
    <SettingsSection key={key} title={t(name)}><SettingsRows>{rows}</SettingsRows></SettingsSection>;
  const title = t("Settings");
  if (error) return <SettingsPage title={title}><Banner announce="assertive" tone="danger">{error}</Banner></SettingsPage>;
  const sections = Object.entries(groups).map(([name, fields]) => section(name, data
    ? data.settings.filter(row => Object.hasOwn(fields, row.key)).map(row => field(row, fields[row.key]))
    : Object.entries(fields).map(([key, [label, help]]) =>
      <SettingsRow label={t(label)} key={key} meta={<Skeleton width="var(--space-16)" height="var(--icon-md)" />} hint={t(help)}>
        {key === "signInEmails" ? <Textarea disabled rows={4} /> : <Input disabled />}
      </SettingsRow>)));
  const extra = data?.settings.filter(row => !allKeys.has(row.key));
  return <SettingsPage title={title} description={t("Values set here override the environment variables and take effect without a rebuild. Everything else (database, storage, the identity provider, company domains, the public address, the administrator list) stays in the environment.")}>
    {data ? <form onSubmit={event => { event.preventDefault(); void apply(changes); }} className="grid gap-10">
      {sections}
      {extra && section(Object.keys(groups).at(-1)!, extra.map(row => field(row)), "other")}
      <PreviewKeySettings /><TagGroupSettings />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {message && <Banner announce="assertive" tone="danger">{message}</Banner>}
        {!message && !saving && data.changed && <Banner announce="polite" tone="success">{data.changed.length ? t("Saved. Other replicas follow within half a minute.") : t("Nothing changed.")}</Banner>}
        {dirty && <Button variant="ghost" disabled={saving} onClick={() => setChanges({})}>{t("Discard")}</Button>}
        <Button type="submit" disabled={!dirty || saving} variant="primary">{t("Save changes")}</Button>
      </div>
    </form> : <div aria-busy="true" className="grid gap-10">{sections}</div>}
  </SettingsPage>;
}
