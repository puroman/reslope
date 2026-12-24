import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { GET } from "@/lib/application/site-edit-frame";
import { POST } from "@/lib/application/edit";
import { closeDbForTests } from "@/lib/db";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { createSite } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { u8 } from "./helpers";

isolatePostgres();
let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "edit-preview-"));
  vi.stubEnv("RESLOPE_DATA_DIR", directory);
});
afterEach(async () => {
  await drainAfterResponseWork();
  await closeDbForTests();
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

export async function upload(source: string) {
  const { site } = await createSite({ mode: "file", filename: "index.html", bytes: u8(source) });
  return site;
}

const address = (slug: string, action: string) => new URL(`/api/v1/artifacts/${slug}/${action}`, "http://editor.example.test");
export function frame(slug: string, credential?: string, id?: string) {
  const url = address(slug, "edit-frame");
  if (id !== undefined) url.searchParams.set("version", id);
  const headers = new Headers();
  if (credential) headers.set("x-edit-token", credential);
  return GET(new Request(url, { headers }), { params: Promise.resolve({ slug }) });
}

export function save(slug: string, edit: { content: string; method?: "visual" }, credential?: string) {
  const headers = new Headers({ "content-type": "application/json" });
  if (credential) headers.set("x-edit-token", credential);
  const request = new Request(address(slug, "edit"), { method: "POST", headers, body: JSON.stringify(edit) });
  return POST(request, { params: Promise.resolve({ slug }) });
}
