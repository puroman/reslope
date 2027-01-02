import { readFileSync } from "node:fs";

type Exception = { package: string; license: string; reason: string; issue: string };
type Declared = { package: string; version: string; license: string; source: string };
type Policy = { allowed: string[]; declared: Declared[]; exceptionLimit: number; exceptions: Exception[] };
type Package = { name: string; version: string; license: string; scope: string; recorded: boolean };
type Expression = string | { operator: "AND" | "OR"; parts: Expression[] };
type Violation = { code: string; package: string | null; license: string | null; scope: string; action: string };

const policyPath = "config/license-policy.json", exceptionPath = "config/license-exceptions.json";
const json = (path: string) => JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));
const issue = /^https:\/\/github\.com\/puroman\/reslope\/issues\/[1-9]\d*$/;
const keys = (value: object, names: string) => value && typeof value === "object" && Object.keys(value).sort().join() === names
  && Object.values(value).every(text => typeof text === "string" && text.trim());

/** Reads both files and refuses entries that are incomplete or too broad. */
export function loadPolicy(read: (path: string) => any = json): Policy {
  const { allowed, declared, exceptionLimit } = read(policyPath);
  const exceptions = read(exceptionPath);
  if (!Array.isArray(allowed) || !allowed.length || !allowed.every(id => typeof id === "string")) throw new Error(`Check "allowed" in ${policyPath}`);
  for (const entry of declared)
    if (!keys(entry, "license,package,source,version")) throw new Error(`Check this entry in ${policyPath}: ${JSON.stringify(entry)}`);
  for (const entry of exceptions)
    if (!keys(entry, "issue,license,package,reason") || !/^(@[\w.-]+\/)?\w[\w.-]*\*?$/.test(entry.package)
      || typeof parseLicense(entry.license) !== "string" || !issue.test(entry.issue))
      throw new Error(`Check this entry in ${exceptionPath}: ${JSON.stringify(entry)}`);
  return { allowed, declared, exceptionLimit, exceptions };
}

/** An SPDX expression as an ID or { operator, parts }, where AND binds tighter than OR. Throws if it is malformed. */
export function parseLicense(expression: string): Expression {
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? [];
  let at = 0;
  const id = () => {
    const token = tokens[at++] ?? "";
    if (!/^[a-z0-9][a-z0-9.-]*\+?$/i.test(token) || /^(and|or|with)$/i.test(token)) throw new Error("Malformed SPDX expression");
    return token;
  };
  const list = (operator: "AND" | "OR", next: () => Expression): Expression => {
    const parts = [next()];
    while (tokens[at] === operator) { at++; parts.push(next()); }
    return parts.length === 1 ? parts[0] : { operator, parts };
  };
  const one = (): Expression => {
    if (tokens[at] !== "(") {
      const license = id();
      if (tokens[at] !== "WITH") return license;
      at++;
      return license + " WITH " + id();
    }
    at++;
    const inner = either();
    if (tokens[at++] !== ")") throw new Error("Malformed SPDX expression");
    return inner;
  };
  const either = (): Expression => list("OR", () => list("AND", one));
  const tree = either();
  if (at !== tokens.length) throw new Error("Malformed SPDX expression");
  return tree;
}

const passes = (tree: Expression, allowed: string[]): boolean => typeof tree === "string" ? allowed.includes(tree)
  : tree.parts[tree.operator === "AND" ? "every" : "some"](part => passes(part, allowed));
const matches = (pattern: string, name: string) => pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern;

/** Returns one violation for each package, exception or pin that breaks the policy. */
export function checkPolicy(packages: Package[], { allowed, declared, exceptionLimit, exceptions }: Policy) {
  const violations: Violation[] = [], used = new Set<Exception>();
  for (const { name, version, license, scope } of packages) {
    const id = `${name}@${version}`;
    let tree: Expression | undefined;
    try { tree = parseLicense(license); } catch { /* Reported below. */ }
    if (tree && passes(tree, allowed)) continue;
    const granted = exceptions.filter(entry => matches(entry.package, name));
    if (tree && passes(tree, [...allowed, ...granted.map(entry => entry.license)])) {
      // An entry counts as used only when the package fails without it.
      for (const entry of granted)
        if (!passes(tree, [...allowed, ...granted.map(other => other.license).filter(license => license !== entry.license)])) used.add(entry);
      continue;
    }
    violations.push({ code: tree ? "license-not-allowed" : "license-unreadable", package: id, license, scope, action: tree
      ? `The license of ${id} is not allowed. Use another package or version. Only a maintainer can approve an entry in ${exceptionPath}, with a linked issue and a new exceptionLimit in ${policyPath}.`
      : `The license of ${id} is missing or is not a valid SPDX expression. Use another package, or find its license file and ask a maintainer to record it under "declared" in ${policyPath} with a source link.` });
  }
  for (const entry of exceptions) if (!used.has(entry)) violations.push({
    code: "exception-stale", package: entry.package, license: entry.license, scope: "policy",
    action: `No package needs this exception. Remove it from ${exceptionPath} and lower exceptionLimit in ${policyPath}.`,
  });
  for (const entry of declared) if (!packages.some(({ name, version, recorded }) => recorded && name === entry.package && version === entry.version)) violations.push({
    code: "declared-stale", package: `${entry.package}@${entry.version}`, license: entry.license, scope: "policy",
    action: `No package needs this record. Remove it from "declared" in ${policyPath}.`,
  });
  if (exceptionLimit !== exceptions.length) violations.push({
    code: "exception-count", package: null, license: null, scope: "policy",
    action: `${exceptionPath} has ${exceptions.length} entries but exceptionLimit in ${policyPath} is ${exceptionLimit}. Update the pin in the same PR once a maintainer approves the change.`,
  });
  return violations;
}
