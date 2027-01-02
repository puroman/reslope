// Runs plugins, each call in an engine of its own. Its code has no network, no files and no clock of ours: it gets values, returns values, and can ask for what the administrator allowed.
import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
import { pluginAnswer, pluginManifest, type PluginAnswer, type PluginCapabilities, type PluginEvent, type PluginManifest, type PluginPage, type PluginRequest, type PluginSettings } from "@reslope/contracts/site-plugins";
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSWASMModule } from "quickjs-emscripten-core";

const MB = 1024 * 1024, CPU = 300, CALLS = 50, MOST = 5 * MB;
export const MOST_CODE = 256 * 1024;
/** An error of the plugin itself. Its message is for the administrator and never for visitors. */
export class PluginError extends Error {}

/** What a plugin can ask for. Each function is there only when its capability was granted. */
export interface Access { file?(path: string): Promise<string | null>; records?(query: unknown): Promise<unknown>; request?(url: string, options: unknown): Promise<unknown> }

let engine: Promise<QuickJSWASMModule> | undefined;
const SETUP = `((ask, names) => {
  const call = name => async (...values) => JSON.parse(await ask(name, JSON.stringify(values)));
  globalThis.reslope = Object.freeze(Object.fromEntries(names.split(",").filter(Boolean).map(name => [name, call(name)])));
})`;
const RUN = `((run, input) => { const values = JSON.parse(input); return (async () => JSON.stringify(await run(...values)) ?? "null")(); })`;

/** Calls one function of the code with values as JSON. Every call starts from nothing, so no site can leave something behind for the next. */
async function call(code: string, name: string, values: unknown[], access: Access, { cpu = CPU, wall = 10_000 } = {}): Promise<unknown> {
  engine ??= newQuickJSWASMModuleFromVariant(variant);
  const runtime = (await engine).newRuntime(), end = Date.now() + wall, kept: { dispose(): void }[] = [];
  let used = 0, started = 0, calls = 0;
  runtime.setMemoryLimit(16 * MB);
  runtime.setMaxStackSize(256 * 1024);
  runtime.setInterruptHandler(() => used + performance.now() - started > cpu);
  const context = runtime.newContext(), keep = <T extends { dispose(): void }>(value: T) => { kept.push(value); return value; };
  const timed = <T>(work: () => T): T => { started = performance.now(); try { return work(); } finally { used += performance.now() - started; } };
  const problem = (handle: QuickJSHandle) => {
    const error = context.dump(handle) as { name?: string; message?: string } | string;
    const text = typeof error === "object" && error ? `${error.name ?? "Error"}: ${error.message ?? ""}` : String(error);
    return new PluginError(/interrupted/.test(text) ? `${name} ran too long.` : text.slice(0, 300));
  };
  const got = (result: ReturnType<QuickJSContext["evalCode"]>) => { if (result.error) { const error = problem(keep(result.error)); throw error; } return keep(result.value); };
  const given = new Set<Promise<() => void>>();
  try {
    const ask = keep(context.newFunction("ask", (which, input) => {
      const wanted = context.getString(which) as keyof Access, parameters = JSON.parse(context.getString(input)) as unknown[], promise = keep(context.newPromise());
      const answer = (async () => {
        if (!Object.hasOwn(access, wanted)) throw new PluginError("This is not allowed to the plugin.");
        if (++calls > CALLS) throw new PluginError(`A plugin may ask up to ${CALLS} times.`);
        const text = JSON.stringify(await (access[wanted] as (...values: unknown[]) => Promise<unknown>)(...parameters)) ?? "null";
        if (text.length > MOST) throw new PluginError("The answer is too large for a plugin.");
        return text;
      })();
      const settled: Promise<() => void> = answer.then(text => () => { given.delete(settled); promise.resolve(keep(context.newString(text))); }, error => () => { given.delete(settled); promise.reject(keep(context.newError((error as Error).message.slice(0, 300)))); });
      given.add(settled);
      return promise.handle;
    }));
    return await (async () => {
      const names = keep(context.newString(Object.keys(access).join(",")));
      got(timed(() => context.callFunction(got(context.evalCode(SETUP)), context.undefined, ask, names)));
      const module = got(timed(() => context.evalCode(code, "plugin.js", { type: "module" })));
      // A module that waits at its top level gives a promise, and nothing of it is there yet.
      if (context.getPromiseState(module).type === "pending") throw new PluginError("A plugin may not use await outside its functions.");
      const run = keep(context.getProp(module, name));
      if (name === "plugin") return context.dump(run) as unknown;
      if (context.typeof(run) !== "function") throw new PluginError(`The code does not export the function ${name}.`);
      const promise = got(timed(() => context.callFunction(got(context.evalCode(RUN)), context.undefined, run, keep(context.newString(JSON.stringify(values))))));
      for (;;) {
        const jobs = timed(() => runtime.executePendingJobs());
        if (jobs.error) throw problem(keep(jobs.error));
        const state = context.getPromiseState(promise);
        if (state.type === "fulfilled") {
          const text = context.getString(keep(state.value));
          if (text.length > MOST) throw new PluginError(`${name} returned more than 5 MB.`);
          return JSON.parse(text) as unknown;
        }
        if (state.type === "rejected") throw problem(keep(state.error));
        if (!given.size) throw new PluginError(`${name} never finished.`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const next = await Promise.race([...given, new Promise<null>(resolve => { timer = setTimeout(resolve, Math.max(0, end - Date.now()), null); })]);
        clearTimeout(timer);
        if (!next) throw new PluginError(`${name} waited too long.`);
        next();
      }
    })();
  } finally {
    for (const one of kept.reverse()) one.dispose();
    context.dispose();
    runtime.dispose();
  }
}

/** What the code says about itself. Nothing but its manifest is read. */
export async function readPlugin(code: string): Promise<{ manifest: PluginManifest } | { issues: { field: string; message: string }[] }> {
  if (code.length > MOST_CODE) return { issues: [{ field: "", message: "The code may have up to 256 KB." }] };
  let found: unknown;
  try { found = await call(code, "plugin", [], {}); } catch (error) {
    if (error instanceof PluginError) return { issues: [{ field: "", message: error.message }] };
    throw error;
  }
  const parsed = pluginManifest.safeParse(found);
  if (!parsed.success) return { issues: parsed.error.issues.slice(0, 20).map(({ path, message }) => ({ field: ["plugin", ...path].join("."), message })) };
  return { manifest: parsed.data };
}

export interface InstalledPlugin { manifest: PluginManifest; code: string; granted: PluginCapabilities; settings: PluginSettings }
/** One plugin with what it was granted. Sites calls it at fixed places and decides everything around its answers. */
export function runningPlugin({ manifest, code, granted, settings }: InstalledPlugin, access: Access = {}) {
  const { capabilities, settings: declared } = manifest, allowed: Access = {
    ...(capabilities.files && granted.files && access.file && { file: access.file }), ...(capabilities.records && granted.records && access.records && { records: access.records }),
  };
  // Pages and fields never see a secret. Only an event needs one, to sign in somewhere.
  const open = Object.fromEntries(Object.entries(settings).filter(([name]) => !declared[name]?.secret));
  return {
    name: manifest.name, routes: manifest.routes, renders: manifest.render,
    async route(request: Omit<PluginRequest, "settings">): Promise<PluginAnswer> {
      const answer = pluginAnswer.safeParse(await call(code, "route", [{ ...request, settings: open }], allowed));
      if (!answer.success) throw new PluginError("route has to return null, or a type and a body.");
      return answer.data;
    },
    async render(page: Omit<PluginPage, "settings">): Promise<string> {
      const html = await call(code, "render", [{ ...page, settings: open }], allowed);
      if (html !== null && typeof html !== "string") throw new PluginError("render has to return the text of the page, or null to leave it.");
      return html ?? page.html;
    },
    /** All values at once. Each answer is what is wrong with the value, or null. */
    async validate(values: { type: string; value: unknown }[]): Promise<(string | null)[]> {
      const answers = await call(`${code}\nexport const reslopeValidateAll = (values, settings) => Promise.all(values.map(one => validate({ ...one, settings })));`, "reslopeValidateAll", [values, open], {}, { cpu: 2000 });
      if (!Array.isArray(answers) || answers.length !== values.length || answers.some(one => one !== null && typeof one !== "string")) throw new PluginError("validate has to return null, or a text that says what is wrong.");
      return (answers as (string | null)[]).map(one => one === null ? null : one.slice(0, 300));
    },
    async event(event: Omit<PluginEvent, "settings">): Promise<void> {
      await call(code, "event", [{ ...event, settings }], access.request && granted.network.length ? { ...allowed, request: access.request } : allowed, { cpu: 1000, wall: 30_000 });
    },
  };
}
export type RunningPlugin = ReturnType<typeof runningPlugin>;
