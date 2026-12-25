/** `reslope admin export` and `admin diff`: the configuration of the server as a file. Neither changes the server. */
import { randomUUID } from "node:crypto";
import { link, rename, rm, writeFile } from "node:fs/promises";
import type { Command } from "commander";
import { reads } from "./arguments.js";
import { count, type AdminTools } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { AdminAccount, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT, usage } from "./outcome.js";
import { address, compare, fileOf, matchFile, parseFile, readServer, repeatedKeys, revisionOf, yaml, type Extra } from "./server-file.js";

export const wrong = (problems: string[]) => new CliError(problems.join("\n"), EXIT.usage, { code: "invalid_file" });
export const unusable = (key: string) => oneLine(t("{key}: a value is saved that the server cannot use, so the environment decides. In a file this is null.", { key }));

/** All of it goes beside the target first, so that nobody ever finds half a file under the name. */
export async function store(file: string, content: string | Uint8Array, force?: true) {
  const options = { mode: 0o600, flag: "wx" }, temp = file + "." + randomUUID();
  try {
    await writeFile(temp, content, options);
    if (force) return await rename(temp, file);
    const taken = (error: NodeJS.ErrnoException) => {
      throw error.code === "EEXIST" ? new CliError(t("{file} exists already. Name a new file, or replace it with --force.", { file }), EXIT.usage) : error;
    };
    // A link never replaces a file. Where the file system has none, an empty file holds the new name.
    await link(temp, file).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") taken(error);
      await writeFile(file, "", options).catch(taken);
      await rename(temp, file);
    });
  } finally { await rm(temp, { force: true }); }
}

/** A value of the file or the server, for a person. */
export function shown(kind: Extra["kind"], value: unknown) {
  if (value === null) return t({ setting: "the environment decides", tagGroup: "no such group", member: "not a member" }[kind as string] ?? "no such workspace");
  if (kind === "workspace") return (value as { name?: string }).name ?? t("(no name)");
  return Array.isArray(value) ? value.join(", ") || t("(empty)") : String(value);
}
function subject({ member, tagGroup, workspace }: Extra) {
  const place = workspace && (workspace.slug ?? workspace.id);
  return member ? t("{person} in {workspace}", { person: member.email ? `${member.email} (${member.id})` : member.id, workspace: place! }) : tagGroup ?? place;
}
export const line = (row: Extra, ...values: string[]) => "  " + [row.place, subject(row) ?? "", ...values].filter(Boolean).map(oneLine).join("\t");

/**
 * Reads a file, and gives what compares it with the server. All problems come back together, because `admin apply` finds more of them.
 * With problems, the comparison knows only the rest of the file. `prune` also refuses keys that are there twice.
 */
export async function openFile({ source }: Session, everybody: (c: ReslopeClient) => Promise<AdminAccount[]>, name: string, prune?: true) {
  const text = await source(name).catch((error: Error) => usage(t("Cannot read {name}: {message}", { name, message: error.message })));
  const { file, problems } = parseFile(text), repeated = file && prune ? repeatedKeys(text) : [];
  if (!file || repeated.length) throw wrong([...problems, ...repeated]);
  return async (c: ReslopeClient) => {
    const server = address(c.baseUrl);
    // The names in it belong to that other server, so they are not looked up here.
    if (file.server !== undefined && file.server !== server) throw wrong([...problems, oneLine(t("server: the file is for {file}, but this connection is to {server}", { file: file.server, server }))]);
    const state = await readServer(c).catch((error: unknown) => { throw problems.length ? wrong(problems) : error; });
    const accounts = file.workspaces?.some(row => row.members?.length) ? await everybody(c) : [];
    const { matched, problems: unmatched } = matchFile(file, state, accounts), revision = revisionOf(state);
    return { server, state, accounts, matched, problems: [...problems, ...unmatched], revision, serverChanged: file.revision === undefined ? null : file.revision !== revision, ...compare(matched, state) };
  };
}
export type Compared = Awaited<ReturnType<Awaited<ReturnType<typeof openFile>>>>;

export function administerFile(admin: Command, session: Session, { say, asAdmin }: AdminTools, everybody: (c: ReslopeClient) => Promise<AdminAccount[]>) {
  const { io, emit } = session;
  const contents = t("The file has names of workspaces and email addresses of members. In signInDomains and signInEmails it also has the domains and addresses that are allowed to sign in, also of people without an account. It has no secret: no token, passcode, key or address of a link.");

  reads(admin.command("export")).description(t("Write the settings, tag groups, workspaces and members of the server as YAML. Changes nothing"))
    .option("--out <file>", t("write to this new file, which only you can read (default: standard output)"))
    .option("--force", t("replace the file if it exists"))
    .addHelpText("after", contents + " " + t("A setting is null when the environment decides. With --json the same content is one JSON value; with --out too, the file is YAML and the answer names it."))
    .action(({ out: file, force }: { out?: string; force?: true }) => {
      if (force && file === undefined) usage("--force is for --out FILE");
      return asAdmin(async c => {
        const state = await readServer(c), content = fileOf(c.baseUrl, state), text = yaml(content).trimStart();
        if (file === undefined || file === "-") emit(content, () => io.out(text));
        else {
          await store(file, text + "\n", force);
          emit({ file, revision: content.revision, invalidSettings: state.invalidSettings }, () => io.out(t("Written to {file}", { file: oneLine(file) })));
        }
        for (const key of state.invalidSettings) io.err(unusable(key));
      });
    });

  reads(admin.command("diff")).description(t("Compare a file of \"admin export\" with the server. Changes nothing"))
    .argument("<file>", t("YAML or JSON file, or - to read standard input"))
    .addHelpText("after", t("Exit codes: 0 no differences, 6 differences, 2 the file is wrong; then every problem is named with its place. What the file does not mention is not a difference: it is listed as only on the server.") + " " + contents)
    .action(async (name: string) => {
      const read = await openFile(session, everybody, name);
      await asAdmin(async c => {
        const { server, problems, differences, onlyOnServer, revision, serverChanged, state: { invalidSettings } } = await read(c);
        if (problems.length) throw wrong(problems);
        emit({ same: !differences.length, server, revision, serverChanged, differences, onlyOnServer, invalidSettings }, () => {
          say([differences.length ? count(differences.length, "{n} difference:", "{n} differences:") : t("No differences.")]);
          for (const row of differences) io.out(line(row, t("file: {value}", { value: shown(row.kind, row.file) }), t("server: {value}", { value: shown(row.kind, row.server) })));
          if (onlyOnServer.length) say([count(onlyOnServer.length, "Only on the server, not in the file: {n}", "Only on the server, not in the file: {n}")]);
          for (const row of onlyOnServer) io.out(line(row, shown(row.kind, row.server)));
          if (serverChanged !== null) say([serverChanged ? t("The server is not as it was when this file was exported.") : t("The server is as it was when this file was exported.")]);
          say(invalidSettings.map(unusable));
        });
        if (differences.length) throw new CliError("", EXIT.differences);
      });
    });
}
