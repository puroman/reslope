/**
 * The configuration of a server as a file: read the server, write the file, check it and compare the two.
 * Nothing here changes a server. What differs comes back as data.
 */
import { parse } from "yaml";
import { createHash } from "node:crypto";
import { invalid, items, readSettings } from "./admin-config.js";
import { groupNormal } from "./admin-server.js";
import type { AdminAccount, AdminSetting, ReslopeClient, TagGroup } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT } from "./outcome.js";
import { ANONYMOUS } from "./workspace.js";

// Ordinary diffs use the last value. Pruning checks repeated keys separately.
const parseYaml = (source: string): unknown => parse(source, { uniqueKeys: false, merge: true });

/** Null means that the environment decides. */
export type SettingValue = string | number | string[] | null;
type Role = "admin" | "member";
export interface FileMember { id: string; email: string | null; role: Role }
export interface FileWorkspace { id: string; slug: string; name: string; disabled: boolean; members: FileMember[] }
export interface Content { settings: Record<string, SettingValue>; tagGroups: TagGroup[]; workspaces: FileWorkspace[] }
export interface ServerState extends Content {
  /** The settings as the server sent them. */
  rows: AdminSetting[];
  /** Settings with a saved value that the server cannot use. */
  invalidSettings: string[];
}

const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : 1;
/** The order of a list has no meaning. */
const entries = (value: string | number) => items(value).sort();

/** What is read twice, to see whether it moved. */
async function outline(c: ReslopeClient) {
  const rows = await readSettings(c), { tenants } = await c.workspaces();
  return {
    rows, invalidSettings: rows.filter(invalid).map(row => row.key),
    settings: Object.fromEntries(rows.map(({ key, kind, value, source }): [string, SettingValue] => [key, source !== "console" ? null : kind === "list" ? entries(value) : value])),
    workspaces: tenants.filter(row => row.id !== ANONYMOUS).map(({ id, slug, name, disabledAt }) => ({ id, slug, name, disabled: disabledAt !== null })).sort(byId),
  };
}
export async function readServer(c: ReslopeClient): Promise<ServerState> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const found = await outline(c), { groups } = await c.tagGroups(), workspaces: FileWorkspace[] = [];
    for (const row of found.workspaces) {
      const { members } = await c.members(row.id);
      workspaces.push({ ...row, members: members.map(({ user_id: id, email, role }) => ({ id, email: email?.trim() ? email : null, role })).sort(byId) });
    }
    if (JSON.stringify(await outline(c)) === JSON.stringify(found)) return { ...found, tagGroups: groups.map(({ name, label }) => ({ name, label })), workspaces };
  }
  throw new CliError("The settings or the workspaces kept changing while they were read. Try again.", EXIT.changed);
}

/** The same content gives the same revision, whatever the order of the settings. */
export function revisionOf({ settings, tagGroups, workspaces }: Content) {
  const sorted = Object.entries(settings).sort(([a], [b]) => a < b ? -1 : 1);
  return createHash("sha256").update(JSON.stringify([sorted, tagGroups, workspaces])).digest("hex");
}
/** Without a user name, password or query, which could be secret. */
export function address(url: string) {
  const { protocol, host, pathname } = new URL(url);
  return `${protocol}//${host}${pathname}`.replace(/\/+$/, "");
}
export function fileOf(baseUrl: string, state: ServerState) {
  const { settings, tagGroups, workspaces } = state;
  return { version: 1, server: address(baseUrl), revision: revisionOf(state), settings, tagGroups, workspaces };
}

/** Quoted unless every YAML reader takes it as text. Control characters are escaped, because this can go to a terminal. */
const word = (text: string) => /^[A-Za-z][\w.@-]*(?: [\w.@-]+)*$/.test(text) && !/^(?:null|true|false|yes|no|on|off|y|n)$/i.test(text) ? text
  : JSON.stringify(text).replace(/[\x7f-\x9f\u2028-\u202e\u2066-\u2069\ufeff]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
/** Only for plain data: maps, lists, text, numbers, true, false and null. */
export function yaml(value: unknown, indent = ""): string {
  if (typeof value === "string") return word(value);
  if (value === null || typeof value !== "object") return String(value);
  const rows = Array.isArray(value) ? value.map(item => "- " + yaml(item, indent + "  ").trimStart())
    : Object.entries(value).map(([key, item]) => { const text = yaml(item, indent + "  "); return word(key) + ":" + (text.startsWith("\n") ? "" : " ") + text; });
  return rows.length ? rows.map(row => "\n" + indent + row).join("") : Array.isArray(value) ? "[]" : "{}";
}

interface Placed { place: string }
export interface GivenMember extends Placed { id?: string; email?: string; role?: Role }
export interface GivenWorkspace extends Placed { id?: string; slug?: string; name?: string; disabled?: boolean; members?: GivenMember[] }
/** What a file says. What it does not mention, or says wrongly, is not there. */
export interface Given {
  server?: string; revision?: string;
  settings?: (Placed & { key: string; value: unknown })[]; tagGroups?: (Placed & Partial<TagGroup>)[]; workspaces?: GivenWorkspace[];
}

/** Notes every problem with its place, so that all of them can be shown together. */
function notes() {
  const problems: string[] = [];
  return { problems, note(place: string, message: string) { problems.push(oneLine(place + ": " + message)); } };
}

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const deciding = ["tagGroups", "workspaces", "members", "id", "email", "slug", "name"], anywhere = new RegExp(`(?<![&*!\\w])(?:${deciding.join("|")})(?!\\w)`, "g");
/**
 * The keys that decide who is removed, where an entry has one twice or an anchor repeats it: the parser takes the last one and does not say so.
 * So every such word gets a number and the text is parsed once more. Then the parser itself shows each place that it takes for a key.
 */
export function repeatedKeys(source: string): string[] {
  const offsets: number[] = [], numbered = source.replace(anywhere, (word, at: number) => `${word}__${offsets.push(at) - 1}__`), found = new Map<string, { written: Set<number>; twice: Set<number>; read: number }>();
  const row = (name: string) => found.get(name) ?? found.set(name, { written: new Set(), twice: new Set(), read: 0 }).get(name)!;
  /** Visits every map. A valid file is not deeper than this, and an anchor can hold itself. */
  function visit(value: unknown, each: (keys: string[]) => void, depth = 0) {
    if (value === null || typeof value !== "object" || depth > 5) return;
    if (!Array.isArray(value)) each(Object.keys(value));
    for (const item of Object.values(value)) visit(item, each, depth + 1);
  }
  let marked;
  // The number also goes into a word in the name of an anchor, and then its alias leads nowhere.
  try { marked = parseYaml(numbered); }
  catch { return [t("The keys of the file could not be checked for repetitions. With --prune, write it without YAML anchors, aliases or merges")]; }
  visit(marked, keys => {
    const here = new Map<string, number>();
    for (const key of keys) {
      // One without a number is written with an escape.
      const [, name = key, digits = "-1"] = /^(\w+?)__(\d+)__$/.exec(key) ?? [], at = Number(digits), { written, twice } = row(name), other = here.get(name);
      if (!deciding.includes(name)) continue;
      if (other !== undefined) twice.add(other);
      if (other !== undefined || written.has(at) || at < 0) twice.add(at);
      written.add(at); here.set(name, at);
    }
  });
  visit(parseYaml(source), keys => { for (const key of keys) row(key).read++; });
  const lineOf = (at: number) => at < 0 ? "?" : source.slice(0, offsets[at]).split("\n").length;
  return [...found].filter(([, { twice }]) => twice.size).map(([name, { written, twice, read }]) => t("{name}: this key is there twice in one entry, or an anchor repeats it (line {lines}; written: {written}, read: {read}). With --prune each entry must have it once, without YAML anchors or merges: otherwise somebody whom the file names could be removed",
    { name, lines: [...new Set([...twice].map(lineOf))].join(", "), written: written.size, read }));
}

/** Reads a file without asking the server. Without `file` it cannot be read at all. */
export function parseFile(source: string): { file?: Given; problems: string[] } {
  let document: unknown;
  try { document = parseYaml(source); }
  catch (error) { return { problems: [oneLine(t("This is not valid YAML or JSON: {message}", { message: (error as Error).message }))] }; }
  if (!isMap(document)) return { problems: [t("The file must hold one YAML document, and that must be a map with version: 1")] };
  const { problems, note } = notes();

  function map(value: unknown, place: string, known: string[]): Record<string, unknown> {
    if (!isMap(value)) { note(place, t("must be a map")); return {}; }
    for (const key of Object.keys(value)) if (!known.includes(key)) note(place ? place + "." + key : key, t("is not known here. Known: {names}", { names: known.join(", ") }));
    return Object.fromEntries(Object.entries(value).filter(([key]) => known.includes(key)));
  }
  function list<T>(value: unknown, place: string, read: (item: unknown, place: string) => T): T[] | undefined {
    if (value === undefined) return;
    if (Array.isArray(value)) return value.map((item, i) => read(item, `${place}[${i}]`));
    note(place, t("must be a list"));
  }
  function text(value: unknown, place: string, needed = false) {
    if (typeof value === "string" && value.trim()) return value;
    if (value !== undefined) note(place, t("must be text that is not empty; put a number in quotes"));
    else if (needed) note(place, t("is missing"));
  }

  const { version, server, revision, settings, tagGroups, workspaces } = map(document, "", ["version", "server", "revision", "settings", "tagGroups", "workspaces"]);
  if (version !== 1) note("version", version === undefined ? t("is missing. This command reads version 1") : t("must be 1. This command reads no other version"));
  const url = text(server, "server");
  if (url !== undefined && !URL.canParse(url)) note("server", t("must be the address of a server"));
  if (settings !== undefined && !isMap(settings)) note("settings", t("must be a map"));

  function member(item: unknown, place: string): GivenMember {
    const row = map(item, place, ["id", "email", "role"]), { role } = row;
    // An account without an address is exported with null.
    const id = text(row.id, place + ".id"), email = text(row.email ?? undefined, place + ".email");
    if (isMap(item)) {
      if (row.id === undefined && row.email == null) note(place, t("needs an id or an email"));
      if (role !== "admin" && role !== "member") note(place + ".role", t("must be admin or member"));
    }
    return { place, id, email, role: role === "admin" || role === "member" ? role : undefined };
  }
  const file: Given = {
    server: url !== undefined && URL.canParse(url) ? address(url) : undefined, revision: text(revision, "revision"),
    settings: isMap(settings) ? Object.entries(settings).flatMap(([key, value]) => {
      const place = "settings." + key;
      if (typeof value !== "number" || value >= 0 && Number.isSafeInteger(value)) return [{ place, key, value }];
      note(place, t("must be a whole number, not below 0 and not above {max}", { max: Number.MAX_SAFE_INTEGER }));
      return [];
    }) : undefined,
    tagGroups: list(tagGroups, "tagGroups", (item, place) => {
      const row = map(item, place, ["name", "label"]), whole = isMap(item);
      return { place, name: text(row.name, place + ".name", whole), label: text(row.label, place + ".label", whole) };
    }),
    workspaces: list(workspaces, "workspaces", (item, place) => {
      const row = map(item, place, ["id", "slug", "name", "disabled", "members"]), { id, slug, disabled } = row;
      if (isMap(item) && id === undefined && slug === undefined) note(place, t("needs an id or a slug"));
      if (disabled !== undefined && typeof disabled !== "boolean") note(place + ".disabled", t("must be true or false"));
      return { place, id: text(id, place + ".id"), slug: text(slug, place + ".slug"), name: text(row.name, place + ".name"),
        disabled: typeof disabled === "boolean" ? disabled : undefined, members: list(row.members, place + ".members", member) };
    }),
  };
  return { file, problems };
}

export interface MatchedWorkspace extends Omit<GivenWorkspace, "members"> { found?: FileWorkspace; members?: (Placed & FileMember)[] }
/** A file whose every name fits the server. */
export interface Matched { settings?: (Placed & { key: string; value: SettingValue })[]; tagGroups?: (Placed & TagGroup)[]; workspaces?: MatchedWorkspace[] }

/** Looks up what the file names: settings, workspaces and people. Compare only if there are no problems. */
export function matchFile(file: Given, state: ServerState, accounts: AdminAccount[]): { matched: Matched; problems: string[] } {
  const { problems, note } = notes();
  /** Whether this is new. */
  function once(seen: Map<string, string>, keys: string[], place: string) {
    const first = keys.map(key => seen.get(key)).find(Boolean);
    if (first) note(place, t("is the same as {first}. Name it once", { first }));
    for (const key of keys) seen.set(key, place);
    return !first;
  }

  const spelling = (stored: string) => t("write it as the server stores it: {stored}", { stored });

  function entry(item: unknown, place: string, seen: Map<string, string>) {
    if (typeof item !== "string" || !item) note(place, t("must be text"));
    else if (/[\s,]/.test(item)) note(place, t("has white space or a comma. Write each value as its own entry"));
    else if (item !== item.toLowerCase()) note(place, spelling(item.toLowerCase()));
    else if (once(seen, [item], place)) return true;
  }
  function setting(key: string, value: unknown, place: string): SettingValue | undefined {
    const row = state.rows.find(row => row.key === key);
    if (!row) return void note(place, t("this server has no such setting. It has: {names}", { names: state.rows.map(row => row.key).join(", ") }));
    if (value === null) return null;
    if (row.kind === "enum") {
      if (typeof value === "string" && (!row.options || row.options.includes(value))) return value;
      return void note(place, t("must be one of: {options}", { options: [...row.options ?? [], "null"].join(", ") }));
    }
    if (row.kind === "int") {
      // parseFile has checked that it is whole and safe.
      if (typeof value === "number") return value;
      return void note(place, t("must be null or a whole number, without quotes"));
    }
    if (!Array.isArray(value)) return void note(place, t("must be null or a list"));
    const seen = new Map<string, string>();
    return value.filter((item, i): item is string => !!entry(item, `${place}[${i}]`, seen)).sort();
  }

  const people = new Map(accounts.map(row => [row.id, row]));
  function person({ place, id, email }: GivenMember): AdminAccount | undefined {
    const wanted = email?.toLowerCase();
    if (id !== undefined) {
      const found = people.get(id);
      if (!found) return void note(place + ".id", t("no account has the ID {id}", { id }));
      if (wanted === undefined || found.email?.toLowerCase() === wanted) return found;
      return void note(place, t("the ID {id} and the address {email} do not belong together: the account has {address}", { id, email: email!, address: found.email ?? t("no address") }));
    }
    if (wanted === undefined) return;
    const found = accounts.filter(row => row.email?.toLowerCase() === wanted);
    if (found.length === 1) return found[0];
    note(place + ".email", found.length ? t("{count} accounts have the address {email}. Add the id of the one you mean: {ids}", { count: found.length, email: email!, ids: found.map(row => row.id).join(", ") })
      : t("no account has the address {email}", { email: email! }));
  }

  function workspace({ place, id, slug, name, disabled, members }: GivenWorkspace, seen: Map<string, string>): MatchedWorkspace {
    // The server compares slugs in this form. An old one can be stored in another.
    const normal = (slug?: string) => slug?.trim().toLowerCase();
    const holder = slug === undefined ? undefined : state.workspaces.find(row => row.slug === slug) ?? state.workspaces.find(row => normal(row.slug) === normal(slug));
    const found = id === undefined ? holder : state.workspaces.find(row => row.id === id), stored = holder?.slug ?? normal(slug);
    if (id === ANONYMOUS || normal(slug) === ANONYMOUS) note(place, t("the workspace {id} holds the artifacts without an owner. It cannot be changed, so it does not belong in a file", { id: ANONYMOUS }));
    else if (id !== undefined && slug !== undefined && found !== holder) note(place, t("the ID {id} and the slug {slug} do not belong together: on the server it is {workspace}", { id, slug, workspace: `${(found ?? holder)!.id}, ${(found ?? holder)!.slug}` }));
    else if (slug !== stored) note(place + ".slug", spelling(stored!));
    else {
      const names = { id: found?.id ?? id, slug: found?.slug ?? slug };
      once(seen, Object.entries(names).flatMap(([key, name]) => name === undefined ? [] : [key + " " + name]), place);
    }
    const inside = new Map<string, string>();
    return { place, id: found?.id ?? id, slug: found?.slug ?? slug, name, disabled, found, members: members?.flatMap(row => {
      const account = person(row);
      return account && once(inside, [account.id], row.place) && row.role ? [{ place: row.place, id: account.id, email: account.email, role: row.role }] : [];
    }) };
  }

  /** Whether the name is spelled as it is stored, or as it would be. */
  function groupName(name: string, place: string) {
    if (state.tagGroups.some(row => row.name === name)) return true;
    const normal = groupNormal(name);
    if (normal === name) return true;
    note(place + ".name", normal === null ? t("must have 1 to 24 letters, digits, - and _") : spelling(normal));
  }
  const groups = new Map<string, string>(), spaces = new Map<string, string>();
  const matched: Matched = {
    settings: file.settings?.flatMap(({ place, key, value }) => { const found = setting(key, value, place); return found === undefined ? [] : [{ place, key, value: found }]; }),
    tagGroups: file.tagGroups?.flatMap(({ place, name, label }) => name !== undefined && groupName(name, place) && once(groups, [name], place) && label !== undefined ? [{ place, name, label }] : []),
    workspaces: file.workspaces?.map(row => workspace(row, spaces)),
  };
  return { matched, problems };
}

type About = { workspace?: { id: string | null; slug: string | null }; member?: { id: string; email: string | null }; tagGroup?: string; setting?: string };
/** Something on the server that the file does not mention. */
export interface Extra extends Placed, About { kind: "setting" | "tagGroup" | "workspace" | "workspace.name" | "workspace.disabled" | "member"; server: unknown }
/** `server` is null for a group, workspace or member that is only in the file. For a setting, null means that the environment decides. */
export interface Change extends Extra { file: unknown }

/** What differs, in the order of the file, and what is only on the server. */
export function compare(file: Matched, state: ServerState): { differences: Change[]; onlyOnServer: Extra[] } {
  const differences: Change[] = [], onlyOnServer: Extra[] = [];
  function check(about: Extra, value: unknown) {
    if (value === undefined) onlyOnServer.push(about);
    else if (JSON.stringify(value) !== JSON.stringify(about.server)) differences.push({ ...about, file: value });
  }
  for (const { place, key, value } of file.settings ?? []) check({ kind: "setting", place, setting: key, server: state.settings[key] }, value);
  for (const { key } of state.rows) if (!file.settings?.some(row => row.key === key)) check({ kind: "setting", place: "settings." + key, setting: key, server: state.settings[key] }, undefined);

  for (const { place, name, label } of file.tagGroups ?? []) check({ kind: "tagGroup", place, tagGroup: name, server: state.tagGroups.find(row => row.name === name)?.label ?? null }, label);
  for (const { name, label } of state.tagGroups) if (!file.tagGroups?.some(row => row.name === name)) check({ kind: "tagGroup", place: "tagGroups", tagGroup: name, server: label }, undefined);

  for (const { place, id = null, slug = null, name, disabled, members, found } of file.workspaces ?? []) {
    const workspace = { id, slug };
    if (!found) {
      check({ kind: "workspace", place, workspace, server: null }, { ...workspace, name, disabled, members: members?.map(({ id, email, role }) => ({ id, email, role })) });
      continue;
    }
    check({ kind: "workspace.name", place: place + ".name", workspace, server: found.name }, name);
    check({ kind: "workspace.disabled", place: place + ".disabled", workspace, server: found.disabled }, disabled);
    for (const { place, id, email, role } of members ?? []) check({ kind: "member", place: place + ".role", workspace, member: { id, email }, server: found.members.find(row => row.id === id)?.role ?? null }, role);
    for (const { id, email, role } of found.members) if (!members?.some(row => row.id === id)) check({ kind: "member", place: place + ".members", workspace, member: { id, email }, server: role }, undefined);
  }
  for (const row of state.workspaces) if (!file.workspaces?.some(({ found }) => found === row)) check({ kind: "workspace", place: "workspaces", workspace: { id: row.id, slug: row.slug }, server: row }, undefined);
  return { differences, onlyOnServer };
}
