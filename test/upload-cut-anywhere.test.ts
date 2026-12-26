import { zipSync } from "fflate";
import { beforeEach, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { translatorFor } from "@reslope/contracts/i18n";
import { uploadBrowser } from "@reslope/ui/upload/browser-uploads";
import { pickedFiles, pickedFolder, type Picked } from "@reslope/ui/upload/core/files";
import { createUploads, type Upload } from "@reslope/ui/upload/core/publish";
import { uploadApi } from "./fixtures/upload-api";

const api = uploadApi(), saved = new Map<string, string>();
const file = (name: string, body: string | Uint8Array<ArrayBuffer>) => new File([body], name, { lastModified: 1 });
const zipped = zipSync({ "index.html": Buffer.from("<title>Zip</title>") }) as Uint8Array<ArrayBuffer>;
const contents: Record<string, () => Picked> = {
  "a page": () => pickedFiles([file("report.html", "<title>Report</title>")]),
  "a folder": () => pickedFolder(["index.html", "style.css"].map(name => ({ path: "site/" + name, file: file(name, name) }))),
  "an archive": () => pickedFiles([file("site.zip", zipped)]),
};

/** The app of one visitor. A new one stands for the app after it was closed, and keeps only what was saved. */
const app = (request: typeof fetch) => createUploads({
  ...uploadBrowser(request), wait: async () => {},
  saved: { get: key => saved.get(key) ?? null, set: (key, value) => { saved.set(key, value); }, delete: key => { saved.delete(key); } },
}, translatorFor("en"));
const count = async (sql: string) => { await api.publishedTitles(); return Number((await rbacQuery(sql))[0].n); };
const artifacts = () => count("SELECT COUNT(*) AS n FROM sites WHERE deleted_at IS NULL");
const versions = () => count("SELECT COUNT(*) AS n FROM versions v JOIN sites s ON s.id=v.site_id AND s.deleted_at IS NULL");

async function clean() {
  api.reset(); saved.clear();
  for (const table of ["package_jobs", "upload_sessions", "publish_operations"]) await rbacQuery(`DELETE FROM ${table}`);
  await rbacQuery("UPDATE sites SET deleted_at=1 WHERE deleted_at IS NULL");
}
beforeEach(clean);

it.each(Object.keys(contents).flatMap(name => (["an artifact", "a version"] as const).map(kind => [name, kind] as const)))(
  "publishes %s as %s once, wherever the connection is cut", async (name, kind) => {
    const content = contents[name];
    /** Publishes with the request number `at` cut, again until it works. Answers how many requests an undisturbed one makes. */
    async function publish(at: number, cut: "loseRequest" | "loseAnswer") {
      await clean();
      const request = api.visitor(), upload: Upload = { content: content() };
      if (kind === "a version") {
        await app(request).publish(upload);
        await api.publishedTitles();
        const [site] = await rbacQuery("SELECT slug, current_version_id FROM sites WHERE deleted_at IS NULL");
        upload.version = { slug: String(site.slug), expected: String(site.current_version_id) };
      }
      api.log.length = 0;
      let seen = 0;
      api[cut](() => seen++ === at);
      const uploads = app(request);
      let tries = 1;
      while (!await uploads.publish(upload).catch(() => null)) expect(++tries, `${cut} ${at}`).toBeLessThan(4);
      const where = `${cut} ${at}: ${JSON.stringify(api.log.map(({ method, path }) => method + " " + path.replace(/ver_\w+/, "ID")))}`;
      expect(await artifacts(), where).toBe(1);
      expect(await versions(), where).toBe(kind === "a version" ? 2 : 1);
      return api.log.length;
    }
    const steps = await publish(-1, "loseRequest");
    expect(steps).toBeGreaterThan(0);
    for (let at = 0; at < steps; at++) for (const cut of ["loseRequest", "loseAnswer"] as const) await publish(at, cut);
  });
