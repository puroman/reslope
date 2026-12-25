import { errorResponse, json } from "@/lib/api-http";
import { limits } from "@/lib/config";
import { requestBase } from "@/lib/public-base";
import { checkRateLimit, checkUploadRateLimit } from "@/lib/ratelimit";
import { consumeUploadHandoff, HANDOFF_HEADER, mintUploadHandoff, recordHandoffOutcome } from "@/lib/upload-handoff";
import { getUploadSession, ownerKeyFor } from "@/lib/upload-session";
import { archiveFormat, PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { assertUploadOrigin, authorizeUpload, uploadGone } from "./upload-access";
import { receiveUploadedFile } from "./upload-file";

type Context = { params: Promise<{ versionId: string }> };

/** Issues a ticket with which a shell can send the archive without the owner's credentials. */
export async function POST(request: Request, context: Context): Promise<Response> {
  try {
    checkRateLimit(request);
    const { versionId } = await context.params;
    const upload = await getUploadSession(versionId, await ownerKeyFor(request));
    if (!upload) throw uploadGone();
    await assertUploadOrigin(request, upload);
    await authorizeUpload(request, upload);
    const { ownerKey, packageOptions, files } = upload, name = packageOptions?.source === "archive" ? packageOptions.name : undefined;
    if (ownerKey.startsWith("a:")) return json({ error: "Shell upload needs a signed-in account" }, 403);
    if (!name || !archiveFormat(name)) return json({ error: "Shell upload takes one archive: start the upload with package {source: \"archive\", name: \"site.zip\"}" }, 400);
    if (files.length) return json({ error: "This upload already holds its archive; publish it with upload_id" }, 409);
    const { ticket, expiresAt } = await mintUploadHandoff(request, versionId, ownerKey);
    const url = `${requestBase(request)}/api/v1/uploads/${encodeURIComponent(versionId)}/handoff`;
    return json({
      uploadId: versionId, method: "PUT", url, headers: { "X-Upload-Ticket": ticket }, archiveName: name, maxBytes: limits.archiveMaxBytes,
      expiresAt: new Date(expiresAt).toISOString(), singleUse: true, ...handoffCommands(name, url, ticket),
    }, 201);
  } catch (error) { return errorResponse(error); }
}

/** The ticket is the only credential here. It is spent before the first byte is read. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  try {
    checkUploadRateLimit(request);
    const { versionId } = await context.params;
    const ticket = await consumeUploadHandoff(request, versionId, request.headers.get(HANDOFF_HEADER));
    if (!ticket) return json({ error: "This upload ticket is not valid: it is unknown, already used, replaced by a newer ticket, or expired. Ask for a new one with reslope_upload_link (or POST this URL as the owner)" }, 401);
    const open = () => getUploadSession(versionId, ticket.ownerKey);
    try {
      const upload = await open();
      if (upload?.packageOptions?.source !== "archive") throw uploadGone();
      if (!request.body) throw Object.assign(new Error("The request has no body; send the archive with curl -T"), { statusCode: 400 });
      const { bytes } = await (await receiveUploadedFile(request, upload, "original")).json() as { bytes: number };
      const sha256 = (await open())?.files.find(file => file.relpath === PACKAGE_ORIGINAL)?.sha256;
      await recordHandoffOutcome(ticket.id, versionId, "uploaded", { bytes, sha256 });
      return json({ uploaded: true, uploadId: versionId, bytes, sha256: sha256 ?? null, next: "Publish it with reslope_publish (upload_id) or reslope_update (slug, upload_id, expected_version), then poll reslope_upload_status until completed." });
    } catch (error) {
      await recordHandoffOutcome(ticket.id, versionId, "failed");
      throw error;
    }
  } catch (error) { return errorResponse(error); }
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export function handoffCommands(name: string, url: string, ticket: string): { pack: string; command: string } {
  const format = archiveFormat(name), archive = quote(name);
  // `zip` adds to an archive that exists, so a file deleted since would be sent again. A redirect starts afresh.
  const pack = format === "zip" ? `cd <folder> && zip -qr - . > ${quote(`../${name}`)} && cd -   # or on Windows: tar -a -cf ${archive} -C <folder> .`
    : format === "tar" ? `tar -cf ${archive} -C <folder> .`
    : format === "tar.gz" ? `tar -czf ${archive} -C <folder> .`
    : `# already a ${format} archive: upload it as is`;
  return { pack, command: `curl --fail-with-body -sS -T ${archive} -H ${quote(`X-Upload-Ticket: ${ticket}`)} ${quote(url)}` };
}
