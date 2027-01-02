import { webExemption } from "./web-exemption.mjs";
import { execFileSync } from "node:child_process";
import { appendFileSync, globSync, readFileSync } from "node:fs";

const pinFile = "packages/contracts/agent-exceptions.json";
const categories = new Set(["protocol", "provider-callback", "browser-redirect", "public-asset"]);
const manifest = "cli/src/mcp-tools.json";
const routes = "packages/contracts/routes/";
const day = date => date.toISOString().slice(0, 10);
const verbs = /^(get|put|post|delete|patch|options|head|trace)$/i;

export function operations(file, paths) {
  return Object.entries(paths).flatMap(([path, item]) => Object.entries(item)
    .filter(([method]) => verbs.test(method))
    .map(([method, op]) => ({ file, path, method: method.toUpperCase(), operation: op.operationId, security: op.security, agent: op["x-agent"] })));
}

export function validExemption(value, today) {
  if (!value || typeof value.reason !== "string" || !value.reason.trim() ||
      !Number.isSafeInteger(value.issue) || value.issue < 1 || typeof value.expires !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.expires)) return false;
  const date = new Date(value.expires);
  return Number.isFinite(+date) && day(date) === value.expires && value.expires >= today;
}

// These tools specialize the same operation. The guide is a local MCP resource.
const aliases = { reslope_feedback: "listAgentThreads", reslope_templates: "searchArtifacts" };

function readPin() {
  try {
    return JSON.parse(readFileSync(pinFile, "utf8"));
  } catch {
    return null;
  }
}

export function checkParity(entries, tools, commands, today, pin = { permanentLimit: 0 }) {
  const permanent = [];
  const failures = [], exemptions = [], seen = new Set(), mapped = new Set();
  let covered = 0;
  for (const { file, operation, method, path, security, agent } of entries) {
    const route = method + " " + path;
    const fail = reason => failures.push({ file, operation: operation || route, reason });
    if (!operation || seen.has(operation) || seen.has(route)) fail("Missing or duplicate operationId or duplicate " + route);
    seen.add(operation);
    seen.add(route);
    const cookieOnly = security?.length && security.every(option => Object.keys(option).some(key => key.endsWith("SessionCookie")));
    if (agent?.exempt && Object.keys(agent).length === 1) {
      const { issue, reason, expires } = agent.exempt;
      exemptions.push({ file, operation, issue, reason, expires });
      if (!validExemption(agent.exempt, today)) fail("Exemption needs a reason, positive issue number and unexpired YYYY-MM-DD date");
      continue;
    }
    if (cookieOnly) fail("Session cookie required without an expiring exemption");
    if (agent && Object.hasOwn(agent, "permanent")) {
      const value = agent.permanent;
      if (Object.keys(agent).length !== 1 || !value || Object.keys(value).sort().join() !== "category,reason" ||
          !categories.has(value.category) || typeof value.reason !== "string" || !value.reason.trim()) {
        fail("Permanent exception requires only an approved category and non-empty reason");
      } else if (!cookieOnly) {
        permanent.push({ file, operation, method, path, category: value.category, reason: value.reason });
      }
      continue;
    }
    if (!agent || Object.keys(agent).sort().join() !== "cli,mcp") {
      fail("Expected x-agent with mcp and cli or a single exemption");
      continue;
    }
    if (!tools.has(agent.mcp)) fail("Unknown MCP tool " + agent.mcp);
    else mapped.add(agent.mcp);
    if (!commands.has(agent.cli)) fail("Unknown CLI command " + agent.cli);
    if (tools.has(agent.mcp) && commands.has(agent.cli) && !cookieOnly) covered++;
  }
  for (const operation of tools) {
    if (mapped.has(operation)) continue;
    const target = aliases[operation];
    if (operation === "reslope_guide" || (target && entries.some(e => e.operation === target && mapped.has(e.agent?.mcp)))) continue;
    failures.push({ file: manifest, operation, reason: "Orphan MCP tool" });
  }
  const permanentLimit = pin?.permanentLimit;
  const permanentCount = permanent.length;
  const eligible = entries.length - permanentCount;
  if (!Number.isSafeInteger(permanentLimit) || permanentLimit < 0 || Object.keys(pin).length !== 1) {
    failures.push({ file: pinFile, operation: "permanentLimit", reason: "Expected a JSON object with one non-negative integer permanentLimit" });
  } else if (permanentCount !== permanentLimit) {
    failures.push({ file: pinFile, operation: "permanentLimit", reason: "Expected " + permanentLimit + " permanent exceptions, found " + permanentCount });
  }
  return { covered, total: entries.length, eligible, coverage: eligible ? +(100 * covered / eligible).toFixed(2) : 0,
    permanent, permanentCount, permanentLimit: permanentLimit ?? null, failures, exemptions };
}

export function summary(report, today) {
  const limit = day(new Date(+new Date(today) + 30 * 86400000));
  const lines = ["## Agent parity", "", report.coverage + "% (" + report.covered + "/" + report.eligible + " JSON route operations with MCP + CLI, excluding permanent exceptions)", "",
    "### Expired or expiring within 30 days", ""];
  for (const { operation, issue, expires } of report.exemptions) {
    if (expires <= limit) lines.push("- " + operation + " (#" + issue + ") " + (expires < today ? "expired " : "expires ") + expires);
  }
  if (report.webExemption?.expires <= limit) {
    const { issue, expires, routes } = report.webExemption;
    lines.push("- " + routes.length + " web endpoints (#" + issue + ") " + (expires < today ? "expired " : "expires ") + expires);
  }
  if (!lines.at(-1)) lines.push("None");
  lines.push("", "### Permanent exceptions", "", report.permanentCount + " listed, pinned at " + (report.permanentLimit ?? "invalid"), "");
  for (const { method, path, operation, category, reason } of report.permanent) {
    lines.push("- `" + method + " " + path + "` (" + operation + ", " + category + ") " + reason);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const today = day(new Date());
  const entries = globSync(routes + "*.json").sort().flatMap(file => operations(file, JSON.parse(readFileSync(file, "utf8")).paths));
  const tools = new Set(JSON.parse(readFileSync(manifest, "utf8")).tools.map(tool => tool.name));
  // Run the source CLI, so a stale distribution cannot keep a removed command alive.
  const help = execFileSync(process.execPath, ["-e", 'import {run} from "./cli/src/cli.ts"; await run(["help","--json"])'], { encoding: "utf8" });
  const commands = new Set(JSON.parse(help).commands.map(item => item.command));
  const pin = readPin();
  const report = checkParity(entries, tools, commands, today, pin);
  // Report duplicate fragment routes before the OpenAPI generator asserts on them.
  if (report.failures.some(f => f.reason.includes("duplicate"))) return print(report, today);
  const { default: document } = await import("./migration/openapi.mjs");
  const fragments = new Set(entries.map(e => e.method + " " + e.path));
  const generated = operations("scripts/migration/openapi.mjs", document.paths).filter(e => !fragments.has(e.method + " " + e.path));
  const all = checkParity([...entries, ...generated], tools, commands, today, pin);
  report.permanent = all.permanent;
  report.permanentCount = all.permanentCount;
  report.includingGenerated = { covered: all.covered, total: all.total, eligible: all.eligible, coverage: all.coverage };
  report.failures = all.failures;
  report.generated = { covered: all.covered - report.covered, total: generated.length };
  report.exemptions = all.exemptions;
  print(report, today);
}

function print(report, today) {
  report.webExemption = webExemption;
  for (const { file, operation, reason } of report.failures) {
    console.error("::error file=" + file + ",title=Agent parity::" + (operation + " — " + reason).replaceAll("%", "%25").replaceAll("\n", "%0A").replaceAll("\r", "%0D"));
  }
  const message = summary(report, today);
  const summarize = process.argv.includes("--summary");
  if (summarize && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message);
  console.log(process.argv.includes("--json") ? JSON.stringify(report) : summarize ? message : message.split("\n")[2]);
  if (report.failures.length) process.exitCode = 1;
}

if (import.meta.main) await main();
