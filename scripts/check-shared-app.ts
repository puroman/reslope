import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { validateCapabilityDeclaration, type CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { createDataPolicy } from "../src/lib/data/policy";
import { starters } from "../src/lib/template-library/starters";

/** Exercise personal summaries without running uploaded scripts or touching live data. */
export function preflight(candidate: unknown, previous?: unknown) {
  const next = validateCapabilityDeclaration(candidate);
  const prior = previous === undefined ? undefined : validateCapabilityDeclaration(previous);
  const issues = new Set(next.warnings.map(w => "Check " + w.capability + " (" + w.code + ")."));
  function check(label: string, served: CapabilityDeclaration, current = served) {
    const rules = served.db?.sharing;
    if (!rules?.length || !served.user) issues.add(label + " needs user and at least one db.sharing declaration.");
    const policy = (level: "interact" | "owner" | "view", viewerId?: string) =>
      createDataPolicy({ served, current, viewer: { level, viewerId } });
    const participant = policy("interact", "participant"), peer = policy("interact", "peer");
    const owner = policy("owner", "creator"), visitor = policy("view");
    for (const { collection, target } of rules ?? []) {
      const source = "data/users/participant/private/" + collection + "/one";
      const result = target + "/participant/" + collection + "/one";
      if (!participant.canWrite(source) || !participant.canRead(source)) issues.add(label + " blocks the participant's personal records.");
      if ([visitor, owner, peer].some(p => p.canRead(source) || p.canWrite(source) || p.canCopy(source))) {
        issues.add(label + " exposes " + collection + " to another account.");
      }
      if (visitor.canRead(result)) issues.add(label + " exposes " + target + " to viewers.");
      if (!peer.canRead(result) || !participant.canShare(result)) issues.add(label + " blocks reviewed results.");
      if (peer.canShare(result) || participant.canWrite(result) || peer.canWrite(result) || owner.canCopy(result)) {
        issues.add(label + " permits unreviewed changes or copying for " + target + ".");
      }
    }
  }
  check("New app", next.declaration);
  if (prior) {
    check("Running page during upgrade", prior.declaration, next.declaration);
    check("Running page after rollback", next.declaration, prior.declaration);
    for (const rule of prior.declaration.db?.sharing ?? []) {
      const replacement = next.declaration.db?.sharing?.find(entry => entry.collection === rule.collection);
      if (!isDeepStrictEqual(rule, replacement)) issues.add("Review changed sharing fields for " + rule.collection + ".");
    }
    for (const [name, before] of Object.entries(prior.declaration.db?.actions ?? {})) {
      if (!isDeepStrictEqual(before, next.declaration.db?.actions?.[name])) issues.add("Check clients using " + name + " before replacing it.");
    }
  }
  return [...issues];
}

if (import.meta.main) {
  const read = (path: string) => {
    const input = JSON.parse(readFileSync(path, "utf8"));
    return input.capabilities ?? input;
  };
  const [candidate, previous] = process.argv.slice(2);
  const issues = preflight(candidate ? read(candidate) : starters.find(s => s.id === "activity-club")!.capabilities,
    previous ? read(previous) : undefined);
  if (issues.length) {
    console.error(issues.join("\n"));
    process.exitCode = 1;
  } else console.log("Personal storage and summary policy checks passed. Verify actual content and invitations in a disposable copy.");
}
