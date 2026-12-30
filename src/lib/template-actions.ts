import type { TemplateCopy, TemplateUse } from "@reslope/contracts/templates";
import { apiAuditContext, type AuditContext } from "@/lib/audit";
import { assertCanCreate, EditForbiddenError } from "@/lib/auth";
import { resolveActor, resolveViewer } from "@/lib/authz";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getSite } from "@/lib/db-sites";
import * as store from "@/lib/db-templates";
import { BadRequestError } from "@/lib/errors";
import { assertNoGuestGrant } from "@/lib/guest";
import { createId } from "@/lib/metadata-model";
import { recordRbacAudit } from "@/lib/rbac-access";
import { createSite, forkSite, siteUrl } from "@/lib/sites";
import { getStorage, safeRelativePath } from "@/lib/storage";
import { builtin, current, inspect, manifest, missing, owned, requirePublisher, saved, type Access } from "@/lib/template-catalog";
import { embeddedCredential, privateCredentialFile, type Save, type Update } from "@/lib/template-library";
import { auditor } from "@/lib/token-powers";
import type { Site, Version } from "@/lib/types";

const owner = (actor: Access) => ({ ownerId: actor.userId, tenantId: actor.workspaceId });
const audit = (actor: Access, action: string, id: string, detail: string) =>
  recordRbacAudit(rbacQuery, actor.workspaceId, auditor(actor.session), action, id, detail);
const keyFor = (action: string, input: TemplateUse) => ({
  requestId: input.requestId, fingerprint: sha256hex(JSON.stringify([action, input])),
});
function conflict(): never {
  throw Object.assign(new Error("This request ID was already used. Review the result or choose another ID."), { statusCode: 409 });
}

async function previous(actor: Access, key: store.Key) {
  const found = await store.receipt(actor, key);
  if (found && found.fingerprint !== key.fingerprint) conflict();
  return found;
}

// Both concurrent requests may stage files. Only the winner commits a publication and its receipt.
// The normal publisher rolls back the loser and removes its staged tree.
class Replayed extends Error {}
async function first(actor: Access, key: store.Key) {
  const checked = await current(actor);
  if (await previous(checked, key)) throw new Replayed();
  return checked;
}

function creation(actor: Access, key: store.Key, commit: (checked: Access, site: Site) => Promise<void>): AuditContext {
  const { request, session } = actor;
  return {
    ...apiAuditContext(request, resolveActor(resolveViewer(request, session))),
    async privateCreation(created) {
      const checked = await first(actor, key);
      const site = await getSite(created.id);
      if (!site || site.ownerId !== checked.userId || site.tenantId !== checked.workspaceId || site.visibility !== "private") conflict();
      await commit(checked, site);
    },
  };
}

/** Inspect text in bounded windows. Adjacent windows overlap so a split key is still detected. */
async function credentialLocation(files: string[], version: Version) {
  if (embeddedCredential(JSON.stringify(version.capabilities), "capabilities.json")) return "the capability declarations";
  const privateFile = files.find(privateCredentialFile);
  if (privateFile) return JSON.stringify(privateFile);
  const storage = getStorage(version.packageMeta ? "package" : "website");
  for (const path of files) {
    if (path.split("/").at(-1)?.includes(".") && !/(?:\.env(?:\.\w+)?|\.(?:[cm]?[jt]sx?|html?|jsonl?|xml|vue|svelte|map|ya?ml|txt|toml|ini|conf|config|properties|pem|sh|py|md|css|csv|tsv|sql|svg))$/i.test(path)) continue;
    const size = await storage.sizeOf(version.siteId, version.id, path);
    if (size == null) missing();
    const chunk = 256 * 1024;
    let carry = "";
    for (let offset = 0; offset < size; offset += chunk) {
      const { bytes } = await storage.readRange(version.siteId, version.id, path, offset, Math.min(size, offset + chunk) - 1);
      const text = carry + Buffer.from(bytes).toString();
      if (embeddedCredential(text, path)) return JSON.stringify(path);
      carry = text.slice(-1024);
    }
  }
  return null;
}

export async function save(actor: Access, input: Save) {
  const key = keyFor("save", input);
  const workspace = input.scope === "workspace";
  if (workspace) requirePublisher(actor);
  const replay = async () => {
    const prior = await previous(actor, key);
    if (!prior || !(await store.candidates(actor, prior.templateId)).length) conflict();
    return inspect(actor, prior.templateId);
  };
  if (await previous(actor, key)) return replay();
  const { site, version } = await owned(actor, input.slug, input.versionId);
  const { files } = await manifest(site, version);
  const location = await credentialLocation(files, version);
  if (location) throw new BadRequestError("Review " + location + " and remove credentials before saving a template.");
  const id = createId("template");
  async function write(checked: Access, target: Site) {
    await owned(checked, input.slug, input.versionId);
    if (workspace) {
      requirePublisher(checked);
      await assertNoGuestGrant(rbacQuery, target, null);
      if (target.id === site.id) conflict();
    }
    await store.insert(checked, id, target, target.currentVersionId, input);
    await store.record(checked, key, id, target.currentVersionId);
    await audit(checked, "template.save", id, JSON.stringify({ scope: input.scope, siteId: target.id, versionId: target.currentVersionId }));
  }
  try {
    if (workspace) {
      await assertCanCreate(actor.request);
      const snapshot = await forkSite(site.slug, owner(actor), creation(actor, key, write), input.versionId, undefined, input.versionId, input.title);
      if (!snapshot) missing();
    } else {
      await rbacTransaction(async () => write(await first(actor, key), site));
    }
  } catch (error) {
    if (error instanceof Replayed) return replay();
    throw error;
  }
  return inspect(actor, id);
}

export async function use(actor: Access, id: string, input: TemplateUse): Promise<TemplateCopy> {
  await assertCanCreate(actor.request);
  const key = keyFor("use:" + id, input);
  const answer = (site: Site, versionId: string) => ({
    slug: site.slug, title: site.title, versionId, url: siteUrl(site.slug), templateId: id,
  });
  const replay = async () => {
    const prior = await previous(actor, key);
    const copy = prior?.siteId && await getSite(prior.siteId);
    if (!copy || copy.deletedAt || copy.takenDownAt || copy.ownerId !== actor.userId || copy.tenantId !== actor.workspaceId) conflict();
    return answer(copy, prior.versionId);
  };
  if (await previous(actor, key)) return replay();
  const original = builtin(id) ?? await saved(actor, id);
  const { summary } = original, title = input.title ?? summary.title;
  const context = creation(actor, key, async (checked, site) => {
    if ("site" in original) await saved(checked, id);
    await store.record(checked, key, id, site.currentVersionId, site.id);
    await audit(checked, "template.use", site.id, JSON.stringify({ templateId: id, versionId: summary.versionId }));
  });
  try {
    if ("site" in original) {
      const { site } = original;
      const copy = await forkSite(site.slug, owner(actor), context, site.currentVersionId, undefined, summary.versionId, title);
      if (!copy) missing();
      return answer(copy.site, copy.version.id);
    }
    const { files, capabilities } = original.starter;
    const content = summary.kind === "single" ? { mode: "paste" as const, html: files["index.html"] }
      : { mode: "folder" as const, files: Object.entries(files).map(([path, text]) => ({ relpath: safeRelativePath(path), bytes: Buffer.from(text) })) };
    const copy = await createSite({ ...content, capabilities, title }, owner(actor), context);
    return answer(copy.site, copy.version.id);
  } catch (error) {
    if (error instanceof Replayed) return replay();
    throw error;
  }
}

export async function manage(actor: Access, id: string, patch?: Update, expectedScope?: string | null) {
  const result = await rbacTransaction(async () => {
    const checked = await current(actor);
    const stale = patch ? undefined : await store.removable(checked, id);
    const entry = stale ?? (await saved(checked, id)).entry;
    if (!entry.metadata.canManage) throw new EditForbiddenError("You cannot manage this template.");
    if (expectedScope != null && expectedScope !== entry.metadata.scope) missing();
    const outcome = await store.change(entry, patch);
    await audit(checked, patch ? "template.update" : "template.delete", id, entry.metadata.scope);
    return outcome;
  });
  return patch ? inspect(actor, id) : { ok: true, ...result };
}
