// What pool.ts and worker.ts say to each other.
import type { PluginEvent, PluginManifest } from "@reslope/contracts/site-plugins";
import type { Answer as WebAnswer, Seen } from "./compare";
import type { InstalledPlugin } from "./plugins";
import type { SiteRules } from "./rules";
import type { Page, Visit } from "./serve";

/** An error of the plugin itself. Its message is for the administrator and never for visitors. */
export class PluginError extends Error {}

export type Issues = { issues: { field: string; message: string }[] };
export interface Tasks {
  /** `key` names the version. Its manifest is asked for only when the thread does not know it. */
  page(input: { key: string; visit: Visit }): Promise<Page>;
  /** The rules of a version with its templates, or what is wrong with them. */
  rules(input: { rules: string | null; files: string[]; app?: string }): Promise<{ rules: SiteRules } | Issues>;
  /** What one answer of a website holds, with the addresses on the same host name that it leads to. */
  look(input: { answer: WebAnswer; address: string; hosts: string[] }): Promise<{ seen: Seen; links: string[] }>;
  readPlugin(input: { code: string }): Promise<{ manifest: PluginManifest } | Issues>;
  validate(input: { plugin: InstalledPlugin; values: { type: string; value: unknown }[] }): Promise<(string | null)[]>;
  event(input: { plugin: InstalledPlugin; event: Omit<PluginEvent, "settings"> }): Promise<void>;
}
/** What a task may ask for while it runs. */
export interface Callbacks {
  manifest?(): Promise<{ rules: string | null; files: string[]; createdAt?: string }>;
  file?(path: string): Promise<Uint8Array | null>;
  records?(query: unknown): Promise<unknown>;
  plugins?(names: string[]): Promise<InstalledPlugin[]>;
  request?(url: string, options: unknown): Promise<unknown>;
}
export type Answer = { value: unknown } | { error: string; plugin: boolean };
export type Ask = { task: keyof Tasks; input: unknown } | { answer: number; value?: unknown; error?: string };
export type Told = { ready: true } | { done: Answer } | { ask: number; name: string; values: unknown[] };
