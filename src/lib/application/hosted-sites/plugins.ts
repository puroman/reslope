// Plugins of Sites. Only an administrator of the server reaches this, in person or through a token with plugins:admin.
import type { PluginSettings } from "@reslope/contracts/site-plugins";
import { sha256hex } from "@/lib/crypto";
import { conflict, invalid } from "@/lib/hosted-sites/errors";
import { findPlugin, listPlugins, NOTHING, notGranted, pluginOf, pluginUses, removePlugin, savePlugin, type Plugin } from "@/lib/hosted-sites/plugins";
import { keepSecret } from "@/lib/kept-secret";
import { settingBox } from "@/lib/site-plugins";
import { inThread } from "@/lib/site-rules";
import { lockSuffix } from "./artifact";
import { handle } from "./context";
import { administrators } from "./management";
import { byOf } from "./records";

const describe = ({ name, manifest, hash, settings, granted, enabled, installedAt, updatedAt }: Plugin, sites: string[] = []) => ({
  name, version: manifest.version, description: manifest.description, enabled, asks: notGranted(manifest, NOTHING), missing: notGranted(manifest, granted), routes: manifest.routes, render: manifest.render, fieldTypes: manifest.fieldTypes, events: manifest.events,
  settings: Object.fromEntries(Object.entries(manifest.settings).map(([key, { default: preset = null, secret, ...about }]) => [key, { ...about, secret, default: preset, ...(secret ? { set: Object.hasOwn(settings, key) } : { value: settings[key] ?? preset }) }])),
  hash, sites, installedAt, updatedAt,
});
const unset = ({ manifest, settings }: Plugin) => Object.entries(manifest.settings).filter(([name, { required, default: preset }]) => required && preset === undefined && !Object.hasOwn(settings, name)).map(([name]) => name);

export const pluginHandlers = {
  plugin_list: handle("plugin_list", { async run({ q }) { const uses = await pluginUses(q); return { plugins: (await listPlugins(q)).map(plugin => describe(plugin, uses.get(plugin.name))) }; } }),
  plugin_get: handle("plugin_get", {
    async run({ q }, { plugin: name }) { const plugin = await pluginOf(q, name); return { plugin: describe(plugin, (await pluginUses(q)).get(name)), code: plugin.code }; },
  }),
  plugin_install: handle("plugin_install", {
    async prepare(_context, { code }) {
      const read = await inThread("plugins", "readPlugin", { code });
      if ("issues" in read) throw invalid("invalid_plugin", `This is not a plugin. ${read.issues.slice(0, 5).map(({ field, message }) => field ? `${field}: ${message}` : message).join(" ")}`, { issues: read.issues });
      return read.manifest;
    },
    async run(context, { code }, manifest) {
      const { q, now, record, notify } = context, before = await findPlugin(q, manifest.name, lockSuffix(true)), granted = before?.granted ?? NOTHING;
      // A setting that became a secret or changed its type is asked for again.
      const settings = Object.fromEntries(Object.entries(before?.settings ?? {}).filter(([name]) => manifest.settings[name]?.type === before!.manifest.settings[name]?.type && manifest.settings[name]?.secret === before!.manifest.settings[name]?.secret));
      const plugin: Plugin = { name: manifest.name, manifest, code, hash: sha256hex(code), settings, granted, enabled: false, installedAt: before?.installedAt ?? now, updatedAt: now };
      plugin.enabled = !!before?.enabled && !notGranted(manifest, granted).length && !unset(plugin).length;
      await savePlugin(q, plugin, byOf(context));
      await record({ target: plugin.name, before: before && { version: before.manifest.version, hash: before.hash }, after: { version: manifest.version, hash: plugin.hash, enabled: plugin.enabled, asks: notGranted(manifest, NOTHING) } });
      for (const id of await administrators(q)) await notify(id, `The plugin ${plugin.name} ${manifest.version} was installed for sites${plugin.enabled ? " and is in use" : ""}.`);
      return { plugin: describe(plugin, (await pluginUses(q)).get(plugin.name)) };
    },
  }),
  plugin_enable: handle("plugin_enable", {
    async run(context, { plugin: name, allow }) {
      const { q, now, record } = context, before = await pluginOf(q, name, lockSuffix(true)), { manifest } = before;
      const granted = { files: allow.includes("files"), records: allow.includes("records"), network: allow.filter(one => one.startsWith("network:")).map(one => one.slice(8)) };
      const open = notGranted(manifest, granted), asks = notGranted(manifest, NOTHING), extra = allow.filter(one => !asks.includes(one)), needed = unset(before);
      if (extra.length) throw invalid("not_asked_for", `The plugin does not ask for ${extra.join(", ")}.`, { asks });
      if (open.length) throw conflict("capabilities_not_allowed", `The plugin needs ${open.join(", ")}. Allow all of it, or do not enable it.`, { asks });
      if (needed.length) throw conflict("settings_missing", `Set ${needed.join(", ")} first.`, { settings: needed });
      const after = { ...before, granted, enabled: true, updatedAt: now };
      await savePlugin(q, after, byOf(context));
      await record({ target: name, before: { enabled: before.enabled }, after: { enabled: true, allowed: allow, version: manifest.version, hash: before.hash } });
      return { plugin: describe(after, (await pluginUses(q)).get(name)) };
    },
  }),
  plugin_disable: handle("plugin_disable", {
    async run(context, { plugin: name }) {
      const { q, now, record } = context, before = await pluginOf(q, name, lockSuffix(true)), after = { ...before, enabled: false, updatedAt: now }, sites = (await pluginUses(q)).get(name) ?? [];
      await savePlugin(q, after, byOf(context));
      await record({ target: name, before: { enabled: before.enabled }, after: { enabled: false, sites } });
      return { plugin: describe(after, sites) };
    },
  }),
  plugin_configure: handle("plugin_configure", {
    async run(context, { plugin: name, settings: wanted }) {
      const { q, now, record } = context, before = await pluginOf(q, name, lockSuffix(true)), { manifest } = before, settings: PluginSettings = { ...before.settings };
      for (const [key, value] of Object.entries(wanted)) {
        const about = Object.hasOwn(manifest.settings, key) ? manifest.settings[key] : undefined;
        if (!about) throw invalid("unknown_setting", `The plugin has no setting "${key}".`, { settings: Object.keys(manifest.settings) });
        if (value === null) { delete settings[key]; continue; }
        if (typeof value !== about.type || (about.options && !about.options.includes(String(value)))) throw invalid("invalid_setting", `${key} must be ${about.options ? `one of ${about.options.join(", ")}` : `a ${about.type}`}.`);
        settings[key] = about.secret ? keepSecret(String(value), settingBox(name, key)) : value;
      }
      const after = { ...before, settings, updatedAt: now }, needed = unset(after);
      if (before.enabled && needed.length) throw conflict("settings_missing", `The plugin is in use and needs ${needed.join(", ")}.`, { settings: needed });
      await savePlugin(q, after, byOf(context));
      await record({ target: name, after: { settings: Object.keys(wanted) } });
      return { plugin: describe(after, (await pluginUses(q)).get(name)) };
    },
  }),
  plugin_remove: handle("plugin_remove", {
    async run(context, { plugin: name }) {
      const { q, record } = context, { manifest, hash } = await pluginOf(q, name, lockSuffix(true)), sites = (await pluginUses(q)).get(name) ?? [];
      await removePlugin(q, name);
      await record({ target: name, before: { version: manifest.version, hash, sites }, after: null });
      return { removed: name, sites };
    },
  }),
};
