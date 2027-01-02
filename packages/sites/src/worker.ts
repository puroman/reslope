// The thread that reads rules, makes pages and runs plugins. All of that can take long with the files of somebody else, so pool.ts can end it from outside. It asks the other side for every file and record.
import { look } from "./compare";
import { PluginError, type Ask, type Answer, type Tasks, type Told } from "./jobs";
import { checkTemplates, type Source } from "./pages";
import { readPlugin, runningPlugin, type InstalledPlugin } from "./plugins";
import { readRules, type SiteRules } from "./rules";
import { serve } from "./serve";

const port = self as unknown as { postMessage(value: Told): void; onmessage: ((event: { data: Ask }) => void) | null };
const open = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
let last = 0;
const ask = <T>(name: string, ...values: unknown[]) => new Promise<T>((resolve, reject) => {
  open.set(++last, { resolve: resolve as (value: unknown) => void, reject });
  port.postMessage({ ask: last, name, values });
});
const source = (modified?: string): Source => ({ file: path => ask("file", path), records: query => ask("records", query), modified });

/** The files of a version never change, so neither do its rules. Their templates are kept with them. */
const known = new Map<string, { rules: SiteRules; modified?: string }>();
async function rulesOf(key: string) {
  let found = known.get(key);
  if (!found) {
    const { rules, files, createdAt } = await ask<{ rules: string | null; files: string[]; createdAt?: string }>("manifest"), result = readRules(rules, files);
    if ("issues" in result) throw new Error("The rules of the version are not valid");
    found = { rules: result.rules, modified: createdAt };
  }
  known.delete(key);
  known.set(key, found);
  if (known.size > 50) known.delete(known.keys().next().value!);
  return found;
}

const tasks: Tasks = {
  async page({ key, visit }) {
    const { rules, modified } = await rulesOf(key), from = source(modified);
    const plugins = rules.plugins.length ? await ask<InstalledPlugin[]>("plugins", rules.plugins) : [];
    const access = { file: async (path: string) => { const body = await from.file(String(path)); return body && new TextDecoder().decode(body); }, records: (query: unknown) => ask("records", query) };
    return serve(rules, from, visit, plugins.map(plugin => runningPlugin(plugin, access)));
  },
  async rules({ rules: text, files, app }) {
    const result = readRules(text, files, app);
    if ("issues" in result) return result;
    const issues = await checkTemplates(result.rules, source().file);
    return issues.length ? { issues } : result;
  },
  look: ({ answer, address, hosts }) => look(answer, new URL(address), new Set(hosts)),
  readPlugin: ({ code }) => readPlugin(code),
  validate: ({ plugin, values }) => runningPlugin(plugin).validate(values),
  event: ({ plugin, event }) => runningPlugin(plugin, { request: (url, options) => ask("request", url, options) }).event(event),
};

port.onmessage = async ({ data }) => {
  if ("answer" in data) {
    const waiting = open.get(data.answer);
    open.delete(data.answer);
    if (data.error === undefined) waiting?.resolve(data.value); else waiting?.reject(new Error(data.error));
    return;
  }
  open.clear();
  const answer: Answer = await (tasks[data.task] as (input: unknown) => Promise<unknown>)(data.input).then(value => ({ value }), (error: Error) => ({ error: error.message, plugin: error instanceof PluginError }));
  port.postMessage({ done: answer });
};
port.postMessage({ ready: true });
