/** `reslope sites`, `reslope grants` and their part of `reslope admin`. They are made from the list of operations that the server and the MCP tools use too. */
import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { InvalidArgumentError, type Command } from "commander";
import { reads } from "./arguments.js";
import type { Session } from "./cli.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";
import { placeFor, writePrivate } from "./saved-files.js";

interface Field { type?: string; enum?: unknown[]; description?: string; default?: unknown; items?: Field; properties?: Record<string, Field>; anyOf?: Field[] }
interface Operation {
  name: string; summary: string; method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; cli: string; person: string;
  file?: string; folder?: string; secret?: string; prints?: string; address: string[]; properties: Record<string, Field>; required: string[];
}
export const siteOperations = JSON.parse(readFileSync(new URL("../src/site-operations.json", import.meta.url), "utf8")) as Operation[];
const GROUPS: Record<string, string> = {
  "sites": "Sites on their own host names, for people and agents", "grants": "Restricted tokens for agents that run your sites. Needs the management credential",
  "sites records": "The articles and other records of a site", "sites icon": "The icon of a site", "sites media": "The pictures and documents of a site", "sites content": "All content of a site as one file", "sites files": "The files of a version",
  "sites shares": "Public links, and their pages on the share domain", "sites webhooks": "Signed messages about a site to your own address", "sites imports": "Records from the JSON API of another CMS", "admin plugins": "The plugins of this server for sites",
  "admin workspaces": "The workspaces of Reslope Cloud", "admin workspaces policy": "What every workspace of Reslope Cloud starts with", "reports": "Reports of abuse of a site",
  "grants credential": "The management credential of your own account", "admin domains": "The domains of this server for sites", "admin grants": "The agent tokens of every account",
};
/** The name of an option. `--version` belongs to reslope itself. */
export const flagOf = (name: string) => name === "version" ? "--version-id" : "--" + name.replaceAll("_", "-").replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
const keyOf = (name: string) => flagOf(name).slice(2).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

/** What a person types for a field, as the server wants it. */
function read(name: string, field: Field) {
  const wrong = (text: string): never => { throw new InvalidArgumentError(t(text)); };
  const list = (value: string) => value.split(",").map(word => word.trim()).filter(Boolean);
  return (value: string): unknown => {
    if (name === "expiresInDays") {
      const [, count, unit = "d"] = /^(\d+(?:\.\d+)?)([dh]?)$/.exec(value) ?? wrong("give a time such as 30d or 12h");
      return Number(count) / (unit === "h" ? 24 : 1);
    }
    if (field.type === "array" && !field.items?.properties) return list(value);
    if (field.type === "number" || field.type === "integer") return Number.isFinite(Number(value)) && value.trim() ? Number(value) : wrong("give a number");
    if (field.type === "boolean") return value === "true" || value === "on" ? true : value === "false" || value === "off" ? false : wrong("give on or off");
    if (field.type === "string" || field.enum || !field.type && !field.anyOf) return value;
    if (field.type === "object" && field.properties && !value.trimStart().startsWith("{")) return Object.fromEntries(list(value).map(word => {
      const [key, given] = word.split("=");
      if (!Object.hasOwn(field.properties!, key)) wrong("choose from: " + Object.keys(field.properties!).join(", "));
      return [key, given === undefined || given === "true" ? true : given === "false" ? false : Number.isFinite(Number(given)) ? Number(given) : given];
    }));
    try { return JSON.parse(value); } catch { return wrong("give JSON"); }
  };
}

async function folderFiles(root: string) {
  const files: Record<string, { base64: string }> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name), name = path.slice(join(root, "/").length).replaceAll("\\", "/");
    // A folder of a project holds more than the site. The server leaves these out as well.
    if (/(^|\/)(\.git|node_modules|\.DS_Store)(\/|$)/.test(name)) continue;
    files[name] = { base64: (await readFile(path)).toString("base64") };
  }
  return files;
}

/** For a person: one line for each value, and one for each row of a list. */
export function lines(value: unknown, indent = ""): string[] {
  const word = (item: unknown): string => item === null || item === undefined ? "-" : typeof item === "object" ? JSON.stringify(item) : String(item);
  if (Array.isArray(value)) return value.map(row => indent + oneLine(row && typeof row === "object" ? Object.values(row).map(word).join("\t") : word(row)));
  if (!value || typeof value !== "object") return [indent + oneLine(word(value))];
  return Object.entries(value).flatMap(([name, item]) => item && typeof item === "object" && (!Array.isArray(item) || typeof item[0] === "object")
    ? [`${indent}${name}:`, ...lines(item, indent + "  ")] : [`${indent}${name}: ${oneLine(Array.isArray(item) ? item.map(word).join(", ") : word(item))}`]);
}

export function runningSites(session: Session) {
  const { program, client, make, base, emit, io, context } = session;
  function group(words: string[]): Command {
    if (!words.length) return program;
    const parent = group(words.slice(0, -1)), name = words.at(-1)!;
    return parent.commands.find(command => command.name() === name) ?? parent.command(name).description(t(GROUPS[words.join(" ")] ?? "More about " + name));
  }
  for (const operation of siteOperations) {
    const words = operation.cli.split(" "), { properties, address, required, file, folder, secret } = operation;
    const command = group(words.slice(0, -1)).command(words.at(-1)!).description(t(operation.summary));
    if (operation.method === "GET") reads(command);
    for (const name of address) command.argument(`<${flagOf(name).slice(2)}>`, t(properties[name]?.description ?? ""));
    const source = file ?? folder;
    if (source && !address.includes(source)) command.argument(required.includes(source) ? `<${folder ? "folder" : "file"}>` : `[${folder ? "folder" : "file"}]`, t(folder ? "the folder to send, or one file by its path from here" : "the file to send; - reads standard input"));
    const options = Object.entries(properties).filter(([name]) => !address.includes(name) && name !== source);
    for (const [name, field] of options) {
      const flag = name === "expiresInDays" ? "--expires" : flagOf(name), choices = field.enum ?? field.items?.enum ?? (field.properties && Object.keys(field.properties));
      const about = t((field.description ?? name.replace(/[A-Z_]/g, letter => " " + letter.toLowerCase().replace("_", ""))) + (choices ? ` (${choices.join(", ")})` : ""));
      if (field.type === "boolean") {
        command.option(flag, about);
        // A change can also turn it off. Somebody who leaves both out changes nothing.
        if (["PATCH", "PUT"].includes(operation.method) || required.includes(name)) command.option("--no-" + flag.slice(2), t("the opposite"));
      } else if (required.includes(name)) command.requiredOption(`${flag} <value>`, about, read(name, field));
      else command.option(`${flag} <value>`, about, read(name, field));
    }
    if (secret) command.option("--out <file>", t("write the secret to this new file, readable only by you, instead of showing it"));
    command.action(async (...given: unknown[]) => {
      const values = given.slice(0, command.registeredArguments.length) as string[], flags = command.opts<Record<string, unknown>>(), body: Record<string, unknown> = {};
      address.forEach((name, index) => { body[name] = values[index]; });
      for (const [name] of options) {
        const value = flags[name === "expiresInDays" ? "expires" : keyOf(name)];
        if (value !== undefined) body[name] = value;
      }
      const open = options.find(([name]) => required.includes(name) && body[name] === undefined)?.[0];
      if (open) usage(t("Say {flag} or --no-{name}", { flag: flagOf(open), name: flagOf(open).slice(2) }));
      const place = source ? values[address.length] : undefined;
      if (place !== undefined) {
        if (folder) {
          const found = await stat(place).catch(() => null), name = relative(process.cwd(), place).replaceAll("\\", "/");
          if (found?.isDirectory()) body[folder] = await folderFiles(place);
          else if (found?.isFile() && !name.startsWith("../")) body[folder] = { [name]: { base64: (await readFile(place)).toString("base64") } };
          else usage(t("{file} is not a folder, and not a file below this folder", { file: place }));
        } else {
          const bytes = place === "-" ? Buffer.from(await io.stdin()) : await readFile(place).catch(() => usage(t("The file {file} cannot be read", { file: place })));
          if (properties.name && source === "content" && body.name === undefined && place !== "-") body.name = basename(place);
          if (properties[source!].type !== "string") {
            try { body[source!] = JSON.parse(bytes.toString("utf8")); } catch { usage(t("{file} is not JSON", { file: place })); }
          } else body[source!] = !/base64/i.test(operation.properties[source!].description ?? "") ? bytes.toString("utf8").trim() : bytes.toString("base64");
        }
      }
      const out = flags.out ? await placeFor(String(flags.out)) : undefined;
      // Without the token of this connection: the server refuses the exchange to whoever already has one.
      const c = operation.person === "open" ? make(base(), null).setContext(context()) : client();
      const path = operation.path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(String(body[name])));
      for (const name of address) delete body[name];
      const result = await c.site<Record<string, unknown>>(operation.method, path, body);
      if (out && secret) {
        const value = result[secret];
        if (typeof value !== "string") throw new CliError("The server sent no secret, so no file was written.", EXIT.failed);
        await writePrivate(out, value + "\n");
        result[secret] = null;
        result.file = out;
      }
      const { prints } = operation;
      emit(result, shown => prints && typeof shown[prints] === "string" ? io.out(shown[prints]) : lines(shown).forEach(line => io.out(line)));
    });
  }
}
