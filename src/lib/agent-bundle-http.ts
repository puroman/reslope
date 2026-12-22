import { resolvePublicBase, getSkillVersion, SKILL_VERSION_HEADER } from "@/lib/publish-skill";

export function bundleResponse(request: Request, build: (base: string) => string | Uint8Array, type: string, filename: string): Response {
  const body = build(resolvePublicBase(request.headers));
  return new Response(typeof body === "string" ? body : Buffer.from(body), {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "public, max-age=3600",
      [SKILL_VERSION_HEADER]: getSkillVersion(),
      vary: "Host, X-Forwarded-Proto",
    },
  });
}
