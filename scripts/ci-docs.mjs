import { readFileSync, writeFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8");
const yaml = path => Bun.YAML.parse(read(path));
const code = value => "`" + (typeof value === "object" ? JSON.stringify(value) : String(value)).replaceAll("|", "\\|").replace(/\n\s*/g, " ") + "`";

function fields(object) {
  return Object.entries(object).map(([key, value]) => {
    const values = [value].flat().map(code);
    return `${key} ${values.join(", ")}`;
  }).join("<br>");
}

function triggers(on) {
  if (typeof on === "string" || Array.isArray(on)) return [on].flat().map(code).join("<br>");
  return Object.entries(on).map(([event, options]) => {
    if (event === "schedule") return options.map(fields).join("<br>");
    const { inputs, outputs, secrets, ...filters } = options ?? {};
    return [code(event), fields(filters)].filter(Boolean).join(" ");
  }).join("<br>");
}

function reference() {
  const lines = [
    "| Workflow | Triggers and filters | Jobs and runners | Matrix by job |",
    "| --- | --- | --- | --- |",
  ];
  for (const path of [...new Bun.Glob(".github/workflows/*.{yml,yaml}").scanSync()].sort()) {
    const { name, on, jobs } = yaml(path);
    const runners = [], matrices = [];
    for (const [id, job] of Object.entries(jobs)) {
      const runner = job["runs-on"] ?? job.uses;
      const input = job.with?.runners;
      runners.push(`${code(id)} → ${code(runner)}` +
        (input ? ` (runners ${code(input)})` : ""));
      const matrix = job.strategy?.matrix;
      if (matrix) matrices.push(`${code(id)} → ${typeof matrix === "string" ? code(matrix) : fields(matrix)}`);
    }
    lines.push(`| [${name ?? path}](../${path}) | ${triggers(on)} | ${runners.join("<br>")} | ${matrices.join("<br>") || "—"} |`);
  }
  lines.push("", "[Dependabot](../.github/dependabot.yml)", "");
  for (const update of yaml(".github/dependabot.yml").updates) {
    const dirs = update.directories ?? [update.directory];
    const target = update["target-branch"] ?? "default branch";
    lines.push(`- ${code(update["package-ecosystem"])} in ${dirs.map(code).join(", ")} → ${code(target)} — ${fields(update.schedule)}`);
  }
  return lines.join("\n");
}

// Match direct instructions only. Mentions of promotions, examples and negations are not policy.
export function wrongTarget(text) {
  const sentences = text.replace(/[`*]/g, "").split(/[.!?](?:\s+|$)|\n\s*\n|\n(?=[>-] )/);
  for (const sentence of sentences) {
    const line = sentence.trim().replace(/^[>-] /, "").replace(/\s+/g, " ").toLowerCase()
      .replace("branch internal work from the latest dev and open prs", "internal prs")
      .replace("fork reslope, create a branch from main in your fork and open a pull request", "fork prs")
      .replace(/^external contributors /, "").replace(/pull requests?/, "prs")
      .replace("the default branch, ", "").replace(", the default branch", "").replace("puroman/reslope:", "");
    if (/^(?:open )?internal prs? (?:target|into|to) main$/.test(line)) return "Internal PRs target dev.";
    if (/^(?:open )?fork prs? (?:target|into|to) dev$/.test(line)) return "Fork PRs target main.";
  }
}

if (import.meta.main) {
  const path = "docs/CI.md";
  const doc = read(path);
  const start = "<!-- ci-docs:start -->", end = "<!-- ci-docs:end -->";
  const parts = doc.split(/<!-- ci-docs:(?:start|end) -->/);
  if (parts.length !== 3 || doc.indexOf(start) < 0 || doc.indexOf(start) >= doc.indexOf(end)) {
    console.error(`Restore one ordered pair of ${start} and ${end} in ${path}.`);
    process.exit(1);
  }
  const expected = `${parts[0]}${start}\n\n${reference()}\n\n${end}${parts[2]}`;
  if (process.argv.includes("--check")) {
    if (doc !== expected) {
      console.error("::error file=docs/CI.md::CI documentation is stale. Run `bun run ci:docs` and commit docs/CI.md.");
      process.exitCode = 1;
    }
    for (const file of ["AGENTS.md", "CONTRIBUTING.md"]) {
      const error = wrongTarget(read(file));
      if (error) {
        console.error(`::error file=${file}::${error}`);
        process.exitCode = 1;
      }
    }
    if (!process.exitCode) console.log("CI documentation is up to date.");
  } else {
    writeFileSync(path, expected);
  }
}
